"""
Backends de IA para geração 3D (plugáveis).

Cada backend recebe (task, prompt, image_path, out_path, progress) e deve gravar
um .glb em out_path. Os imports pesados (torch, etc.) são feitos preguiçosamente
DENTRO de cada backend, para o servidor FastAPI subir mesmo sem as libs de ML
instaladas (o /api/health funciona; o job falha com mensagem clara).

Backend padrão: "triposr" (MIT, imagem→3D, ~6-8GB VRAM, roda no Windows).
Selecione outro via variável de ambiente GEN_BACKEND.

Para texto→3D a estratégia é texto→imagem (diffusers) e depois imagem→3D.
"""

import os
import sys
import tempfile
import threading
from pathlib import Path

_MODELS = {}  # cache de modelos carregados por backend
_REMBG_SESSION = None  # sessão do rembg (remoção de fundo) reutilizada


def _validate_mesh(mesh, label="mesh"):
    """Garante que a malha tem geometria REAL antes de exportar. Sem isso, uma
    reconstrução vazia/degenerada gera um GLB 'válido porém vazio' que passa como
    sucesso — exatamente o 'lixo silencioso' que queremos evitar."""
    try:
        import numpy as _np
        nv = len(getattr(mesh, "vertices", []) or [])
        nf = len(getattr(mesh, "faces", []) or [])
        if nv < 4 or nf < 1:
            raise RuntimeError(
                f"{label}: a reconstrução não gerou geometria (v={nv}, f={nf}). "
                "Tente outra imagem (rosto frontal, fundo simples) ou outra qualidade.")
        verts = _np.asarray(mesh.vertices, dtype=_np.float64)
        if verts.size and not _np.isfinite(verts).all():
            raise RuntimeError(f"{label}: malha com coordenadas inválidas (NaN/Inf).")
    except RuntimeError:
        raise
    except Exception:
        pass  # tipo inesperado de mesh — deixa o export decidir


def _get_rembg_session():
    """Sessão do rembg reaproveitada. O modelo (u2net) é baixado/cacheado em
    U2NET_HOME (definido pelo motor para uma pasta persistente). Pré-baixado no
    provisionamento; se faltar, é baixado aqui na 1ª vez."""
    global _REMBG_SESSION
    if _REMBG_SESSION is None:
        import rembg
        _REMBG_SESSION = rembg.new_session(os.environ.get("REMBG_MODEL", "u2net"))
    return _REMBG_SESSION

# Importação do torch serializada: a UI chama /diagnostics (checa CUDA) ao mesmo
# tempo que a geração roda noutra thread; importar torch concorrentemente causa
# "partially initialized module 'torch' ... circular import". O lock garante um
# único import; em caso de falha, removemos o módulo parcial de sys.modules.
_TORCH_LOCK = threading.Lock()
_TORCH = None


def get_torch():
    global _TORCH
    if _TORCH is not None:
        return _TORCH
    with _TORCH_LOCK:
        if _TORCH is None:
            try:
                import torch
                _TORCH = torch
            except BaseException:
                for m in list(sys.modules):
                    if m == "torch" or m.startswith("torch."):
                        sys.modules.pop(m, None)
                raise
    return _TORCH


def _ensure_local_repo_on_path(*names):
    """Adiciona repositórios clonados localmente (ex.: TripoSR) ao sys.path, para
    que `from tsr.system import TSR` funcione após o setup. Procura primeiro no
    diretório de dados GRAVÁVEL (GR3D_GEN_REPOS, ex.: %APPDATA%/Gerador3D/repos —
    onde o app empacotado extrai), depois ao lado deste arquivo (modo dev)."""
    roots = []
    env = os.environ.get("GR3D_GEN_REPOS")
    if env:
        roots.append(Path(env))
    roots.append(Path(__file__).resolve().parent)
    for name in names:
        for root in roots:
            cand = root / name
            if cand.exists():
                if str(cand) not in sys.path:
                    sys.path.insert(0, str(cand))
                break


def cuda_available() -> bool:
    try:
        return bool(get_torch().cuda.is_available())
    except Exception:
        return False


def gpu_info() -> dict:
    """Informações da GPU para escolher o melhor backend.

    Retorna {name, vramGb, cuda}. Em CPU (ou sem torch) devolve cuda=False e
    vramGb=0. Tolerante a falhas: nunca levanta — o diagnóstico depende disto.
    """
    info = {"name": "", "vramGb": 0.0, "cuda": False}
    try:
        torch = get_torch()
        if not torch.cuda.is_available():
            return info
        props = torch.cuda.get_device_properties(0)
        info["name"] = props.name
        info["vramGb"] = round(props.total_memory / (1024 ** 3), 1)
        info["cuda"] = True
    except Exception:
        pass
    return info


# Catálogo de backends para a UI: o que cada um exige e produz. `minVramGb` é o
# mínimo prático para a geração rodar sem estourar a memória. `installable` marca
# os que o app instala com um clique (os demais exigem setup manual/Linux).
BACKEND_CATALOG = {
    "triposr": {
        "label": "TripoSR",
        "minVramGb": 6,
        "texture": False,
        "installable": True,
        "note": "Rápido, leve, sem textura PBR. Ótimo para começar (MIT).",
    },
    "hunyuan-mini": {
        "label": "Hunyuan3D-2mini",
        "minVramGb": 12,
        "texture": False,
        "installable": True,
        "note": "Geometria de altíssima fidelidade. Textura PBR opcional (avançada).",
    },
    "hunyuan-mini-mv": {
        "label": "Hunyuan3D-2mv (multi-imagem)",
        "minVramGb": 12,
        "texture": False,
        "installable": True,
        "multiview": True,
        "note": "Usa várias fotos (frente/costas/lados) para maior fidelidade. "
                "Instala junto com o Hunyuan; o modelo baixa no 1º uso.",
    },
    "trellis": {
        "label": "TRELLIS",
        "minVramGb": 16,
        "texture": True,
        "installable": False,
        "note": "Qualidade alta com textura (Microsoft, MIT). Setup manual — Linux/WSL.",
    },
    "hunyuan": {
        "label": "Hunyuan3D-2.1",
        "minVramGb": 24,
        "texture": True,
        "installable": False,
        "note": "Texturas PBR excelentes. Setup manual; exige bastante VRAM.",
    },
}


def recommend_backend(vram_gb: float) -> str:
    """Melhor backend INSTALÁVEL com um clique para a VRAM disponível.

    Só recomenda backends que o app consegue provisionar sozinho (TripoSR e
    Hunyuan3D-2mini). TRELLIS e Hunyuan3D-2.1 ficam no catálogo como opções
    avançadas (setup manual), mas não são auto-recomendados para não levar o
    usuário a um caminho que não instala com um clique no Windows.
    """
    if vram_gb >= 12:
        return "hunyuan-mini"
    return "triposr"


# ──────────────────────────────────────────────────────────────────────────────
# Texto → imagem (para alimentar os modelos imagem→3D em pedidos text_to_3d)
# ──────────────────────────────────────────────────────────────────────────────

def text_to_image(prompt: str, out_png: str, progress=None) -> str:
    """Gera uma imagem a partir do texto usando diffusers (Stable Diffusion).

    Requer `diffusers`, `transformers` e `torch`. O modelo é configurável via
    T2I_MODEL (padrão: stabilityai/stable-diffusion-xl-base-1.0).
    """
    if progress:
        progress(15, "texto→imagem")
    try:
        torch = get_torch()
        from diffusers import AutoPipelineForText2Image
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(
            "text_to_3d precisa de 'diffusers'+'torch' para o passo texto→imagem. "
            "Instale-os ou envie uma imagem (image_to_3d). Detalhe: " + str(exc)
        )
    model_id = os.environ.get("T2I_MODEL", "stabilityai/stable-diffusion-xl-base-1.0")
    key = f"t2i:{model_id}"
    if key not in _MODELS:
        dtype = torch.float16 if cuda_available() else torch.float32
        pipe = AutoPipelineForText2Image.from_pretrained(model_id, torch_dtype=dtype)
        pipe = pipe.to("cuda" if cuda_available() else "cpu")
        _MODELS[key] = pipe
    pipe = _MODELS[key]
    image = pipe(prompt=prompt, num_inference_steps=25, guidance_scale=6.0).images[0]
    image.save(out_png)
    return out_png


# ──────────────────────────────────────────────────────────────────────────────
# Backend: TripoSR (padrão) — imagem→3D, MIT, leve
# https://github.com/VAST-AI-Research/TripoSR
# ──────────────────────────────────────────────────────────────────────────────

def _install_mcubes_shim():
    """Permite o TripoSR rodar SEM o 'torchmcubes' (que exige compilar C++ no
    Windows). Se o torchmcubes não estiver disponível, registramos um módulo
    fake que implementa marching_cubes via PyMCubes (wheels prontas p/ Windows).
    O TripoSR faz `from torchmcubes import marching_cubes`, então basta o módulo
    existir em sys.modules antes do import."""
    try:
        import torchmcubes  # noqa: F401  (compilado — usa o caminho oficial)
        return
    except Exception:
        pass
    try:
        import types as _types
        import numpy as _np
        _torch = get_torch()
        import mcubes as _mcubes  # PyMCubes (prebuilt wheel)
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(
            "Sem 'torchmcubes' e sem 'PyMCubes'. Instale a geração 3D pela tela "
            "de Configuração (ela instala o PyMCubes). Detalhe: " + str(exc))

    def marching_cubes(vol, thresh):
        v = vol.detach().cpu().numpy().astype("float64")
        verts, faces = _mcubes.marching_cubes(v, float(thresh))
        # O torchmcubes devolve os vértices em zyx e o TripoSR desinverte; o PyMCubes devolve xyz.
        # Sem esta troca o modelo saía espelhado, com as faces para dentro e a cor lida no lugar
        # errado (cinza quase todo). Medido no PC do dono: volume -0,17 -> +0,17 e cor certa.
        verts = verts[:, [2, 1, 0]]
        vt = _torch.from_numpy(_np.ascontiguousarray(verts)).float()
        ft = _torch.from_numpy(_np.ascontiguousarray(faces)).long()
        return vt, ft

    mod = _types.ModuleType("torchmcubes")
    mod.marching_cubes = marching_cubes
    sys.modules["torchmcubes"] = mod
    print("[backends] usando PyMCubes (sem compilar torchmcubes).", flush=True)


def _triposr(task, prompt, image_path, out_path, progress, params=None):
    torch = get_torch()
    from PIL import Image
    params = params or {}

    # Parâmetros de qualidade (pesquisa: mc-resolution 256→512 + remoção de fundo
    # + foreground-ratio são as alavancas que mais melhoram o resultado).
    resolution = int(params.get("mcResolution") or os.environ.get("TRIPOSR_RES", "320"))
    resolution = max(64, min(512, resolution))
    fg_ratio = float(params.get("foregroundRatio") or 0.85)
    remove_bg = params.get("removeBg", True)
    seed = params.get("seed")
    if seed is not None:
        try:
            torch.manual_seed(int(seed))
        except Exception:
            pass

    if progress:
        progress(20, "carregando TripoSR")
    if "triposr" not in _MODELS:
        _ensure_local_repo_on_path("TripoSR", "tsr_repo")
        _install_mcubes_shim()  # garante marching cubes sem compilar
        from tsr.system import TSR
        model = TSR.from_pretrained(
            os.environ.get("TRIPOSR_MODEL", "stabilityai/TripoSR"),
            config_name="config.yaml",
            weight_name="model.ckpt",
        )
        model.renderer.set_chunk_size(8192)
        model.to("cuda" if cuda_available() else "cpu")
        _MODELS["triposr"] = model
    model = _MODELS["triposr"]

    # text_to_3d → primeiro gera uma imagem.
    if task == "text_to_3d" or not image_path:
        tmp = str(Path(tempfile.gettempdir()) / "gr3d_t2i.png")
        image_path = text_to_image(prompt, tmp, progress)

    if progress:
        progress(45, "pré-processando imagem")
    image = Image.open(image_path).convert("RGB")
    # Remoção de fundo (melhora muito o resultado).
    if remove_bg:
        try:
            import numpy as np
            from tsr.utils import remove_background, resize_foreground
            image = remove_background(image, _get_rembg_session())
            image = resize_foreground(image, fg_ratio)
            # O TripoSR espera 3 canais (RGB). Após a remoção de fundo a imagem
            # fica RGBA — compomos sobre cinza (como o run.py oficial) para não
            # dar "tensor a (4) must match tensor b (3)".
            arr = np.array(image).astype(np.float32) / 255.0
            if arr.ndim == 3 and arr.shape[-1] == 4:
                arr = arr[:, :, :3] * arr[:, :, 3:4] + (1.0 - arr[:, :, 3:4]) * 0.5
                image = Image.fromarray((arr * 255.0).astype("uint8"))
            else:
                image = image.convert("RGB")
        except Exception as e:  # noqa: BLE001
            # NUNCA cair em silêncio para a imagem crua: sem remoção de fundo o
            # TripoSR reconstrói o fundo inteiro e gera um modelo ACHATADO. Falhar
            # com mensagem clara é melhor do que entregar lixo silenciosamente.
            import traceback
            traceback.print_exc()
            raise RuntimeError(
                "Falha ao remover o fundo da imagem (rembg). Sem isso o TripoSR "
                "gera um modelo achatado/disforme. Clique em 'Reinstalar / reparar' "
                "na Configuração (ele baixa o modelo de remoção de fundo) e tente de "
                "novo. Detalhe: " + str(e)[:200])

    if progress:
        progress(60, f"reconstruindo 3D (res {resolution})")
    device = "cuda" if cuda_available() else "cpu"
    with torch.no_grad():
        scene_codes = model([image], device=device)
    # A API do TripoSR mudou: versões novas exigem `has_vertex_color` (posicional).
    # Suportamos as duas assinaturas (a nova primeiro, com cor de vértice = True).
    try:
        meshes = model.extract_mesh(scene_codes, True, resolution=resolution)
    except TypeError:
        # API antiga: has_vertex_color é posicional obrigatório — passe-o por nome.
        meshes = model.extract_mesh(scene_codes, resolution=resolution, has_vertex_color=True)

    _validate_mesh(meshes[0], "triposr")
    # O TripoSR entrega o alto em +Z e o rosto em +X; o GLB quer Y para cima e o rosto em +Z.
    try:
        meshes[0].apply_transform([[0, 1, 0, 0], [0, 0, 1, 0], [1, 0, 0, 0], [0, 0, 0, 1]])
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] nao girou o modelo do TripoSR ({exc}).", flush=True)
    if progress:
        progress(88, "exportando GLB")
    meshes[0].export(out_path, file_type="glb")


# ──────────────────────────────────────────────────────────────────────────────
# Backend: TRELLIS (Microsoft) — imagem/texto→3D, MIT, qualidade alta (Linux/16GB+)
# https://github.com/microsoft/TRELLIS
# ──────────────────────────────────────────────────────────────────────────────

def _trellis(task, prompt, image_path, out_path, progress, params=None):
    from PIL import Image
    params = params or {}

    if progress:
        progress(20, "carregando TRELLIS")
    if "trellis" not in _MODELS:
        from trellis.pipelines import TrellisImageTo3DPipeline
        pipe = TrellisImageTo3DPipeline.from_pretrained(
            os.environ.get("TRELLIS_MODEL", "microsoft/TRELLIS-image-large"))
        pipe.cuda()
        _MODELS["trellis"] = pipe
    pipe = _MODELS["trellis"]

    if task == "text_to_3d" or not image_path:
        tmp = str(Path(tempfile.gettempdir()) / "gr3d_t2i.png")
        image_path = text_to_image(prompt, tmp, progress)

    if progress:
        progress(55, "reconstruindo 3D")
    image = Image.open(image_path)
    outputs = pipe.run(image, seed=1)

    if progress:
        progress(88, "exportando GLB")
    from trellis.utils import postprocessing_utils
    glb = postprocessing_utils.to_glb(
        outputs["gaussian"][0], outputs["mesh"][0], simplify=0.95, texture_size=1024)
    glb.export(out_path)


# ──────────────────────────────────────────────────────────────────────────────
# Backend: Hunyuan3D-2.1 (Tencent) — imagem→3D + PBR, texturas excelentes
# https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1
# ──────────────────────────────────────────────────────────────────────────────

def _cutout(image_path):
    """Imagem recortada do fundo (RGBA) para o Hunyuan, que não remove o fundo sozinho: com
    fundo liso ele esculpia uma parede em volta da cabeça. Se o recorte falhar, segue o caminho
    do arquivo e avisa no registro."""
    try:
        from PIL import Image
        return _recortar(Image.open(image_path))
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] fundo nao removido ({exc}); usando a imagem como veio.", flush=True)
        return image_path


def _recortar(imagem):
    """Recorte do fundo. Imagem que já tem transparência (RGBA ou paleta) passa como está.
    O rembg sozinho apagava ombros e roupa num retrato que encosta na borda (personagem azul do
    dono, 2026-12-24). Então, quando o fundo é liso (medido pelas bordas) E a figura encosta na
    borda, refina com o grabCut do OpenCV, semeado pela diferença de cor para o fundo e pelo
    que o rembg tem certeza. Em qualquer outro caso devolve o rembg puro.
    Testado em 1 foto real e exemplos do Hunyuan; não em cabelo solto ou roupa da cor do fundo."""
    import numpy as np
    from PIL import Image
    if "transparency" in imagem.info or imagem.mode in ("LA", "PA"):
        imagem = imagem.convert("RGBA")  # PNG de paleta também pode vir recortado
    if imagem.mode == "RGBA" and imagem.getextrema()[3][0] < 250:
        return imagem
    import rembg
    rgb = imagem.convert("RGB")
    puro = rembg.remove(rgb, session=_get_rembg_session())
    try:
        import cv2
    except ImportError:
        return puro
    pq = rgb.copy()
    pq.thumbnail((1024, 1024))  # grabCut em tamanho limitado; a máscara volta ao tamanho original
    x = np.asarray(pq)
    h, w = x.shape[:2]
    f = max(3, round(.04 * min(h, w)))
    faixas = [x[:f], x[-f:], x[:, :f], x[:, -f:]]
    amostra = np.concatenate([q.reshape(-1, 3) for q in faixas]).astype(float)
    fundo = np.median(amostra, 0)
    # Desvio robusto: a figura costuma encostar numa borda e isso não é fundo irregular.
    dist = np.abs(amostra - fundo).max(1)
    desvio = float(np.median(dist))
    lim = max(12., 4 * desvio)
    if desvio > 6 or float((dist < lim).mean()) < .6:
        return puro  # fundo não uniforme
    toca = max(float((np.abs(q.astype(float) - fundo).max(2) >= lim).mean()) for q in faixas)
    if toca < .1:
        return puro  # figura inteira no quadro: o rembg acerta e o grabCut traria a sombra do chão
    d = np.abs(x.astype(float) - fundo).max(2)
    alfa = np.asarray(puro.getchannel("A").resize((w, h), Image.BILINEAR))
    mk = np.where(d < lim, cv2.GC_PR_BGD, cv2.GC_PR_FGD).astype("uint8")
    borda = np.zeros((h, w), bool)
    borda[:f] = borda[-f:] = True
    borda[:, :f] = borda[:, -f:] = True
    mk[borda & (d < lim)] = cv2.GC_BGD
    mk[alfa > 240] = cv2.GC_FGD
    if not (mk == cv2.GC_FGD).any() or not (mk == cv2.GC_BGD).any():
        return puro
    cv2.grabCut(cv2.cvtColor(x, cv2.COLOR_RGB2BGR), mk, None, np.zeros((1, 65)),
                np.zeros((1, 65)), 5, cv2.GC_INIT_WITH_MASK)
    a = ((mk == cv2.GC_FGD) | (mk == cv2.GC_PR_FGD)).astype("uint8")
    n, lb, st, _ = cv2.connectedComponentsWithStats(a)
    if n < 2:
        return puro
    a = (lb == 1 + st[1:, cv2.CC_STAT_AREA].argmax()).astype("uint8")
    k = max(3, round(.008 * min(h, w)) | 1)
    a = cv2.copyMakeBorder(a, k, k, k, k, cv2.BORDER_REPLICATE)  # não comer a borda encostada
    a = cv2.erode(cv2.morphologyEx(a, cv2.MORPH_CLOSE, np.ones((k, k), "uint8")),
                  np.ones((3, 3), "uint8"), iterations=max(1, round(min(h, w) / 350)))[k:-k, k:-k]
    if (a[alfa > 240] > 0).mean() < .9:
        return puro  # perdeu parte do que o rembg tinha certeza
    rgb.putalpha(Image.fromarray(cv2.GaussianBlur(a * 255, (3, 3), 0)).resize(rgb.size, Image.BILINEAR))
    return rgb


def _load_hunyuan_pipeline(model_id, subfolder):
    """Carrega o pipeline de FORMA (shape) do Hunyuan3D.

    Há dois layouts de pacote conforme a versão do repositório:
      - Hunyuan3D-2 / 2mini → `hy3dgen.shapegen`
      - Hunyuan3D-2.1       → `hy3dshape.pipelines`
    Tentamos o primeiro (cobre o mini, alvo de 12-16GB) e caímos para o segundo.
    """
    _ensure_local_repo_on_path("Hunyuan3D-2", "Hunyuan3D-2.1", "Hunyuan3D-2GP")
    device = "cuda" if cuda_available() else "cpu"
    kwargs = {"use_safetensors": True, "device": device}
    if subfolder:
        kwargs["subfolder"] = subfolder
    try:
        from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline
    except Exception:
        from hy3dshape.pipelines import Hunyuan3DDiTFlowMatchingPipeline
        kwargs.pop("device", None)  # API do 2.1 não aceita device em from_pretrained
    try:
        pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(model_id, **kwargs)
    except TypeError:
        # Versões antigas não aceitam todos os kwargs — tenta só o essencial.
        minimal = {k: v for k, v in kwargs.items() if k in ("subfolder", "use_safetensors")}
        pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(model_id, **minimal)
    if cuda_available() and hasattr(pipe, "enable_flashvdm"):
        try:
            pipe.enable_flashvdm()  # reduz VRAM (caminho mini)
        except Exception:
            pass
    return pipe


def _tirar_hastes(mesh):
    """Tira os poucos triângulos gigantes que às vezes ligam pontos distantes (hastes finas da
    mão ao pé; 8 de 16 formas no PC do dono, conforme a semente). No marching cubes nenhuma
    aresta passa da diagonal de um voxel; as defeituosas passaram de 3 vezes o percentil 99.
    Deixa furos pequenos no lugar."""
    import numpy as np
    tri = mesh.triangles
    aresta = np.linalg.norm(tri - np.roll(tri, 1, axis=1), axis=2).max(axis=1)
    mesh.update_faces(aresta <= 3 * np.quantile(aresta, .99))


def _tirar_soltos(mesh, minimo=.01):
    """Tira os pedaços soltos com menos de 1% das faces (15 de 16 formas no PC do dono tinham de
    1 a 8, flutuando). Peça solta de verdade e muito pequena, como um brinco, também sai."""
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    e, n = mesh.edges, len(mesh.vertices)
    _, rotulo = connected_components(
        coo_matrix((np.ones(len(e), "int8"), (e[:, 0], e[:, 1])), (n, n)), directed=False)
    da_face = rotulo[mesh.faces[:, 0]]
    mesh.update_faces((np.bincount(da_face) >= minimo * len(da_face))[da_face])


def _run_hunyuan(cache_key, default_model, default_subfolder, task, prompt,
                 image_path, out_path, progress, params=None):
    """Núcleo compartilhado pelos backends Hunyuan3D (2.1 e 2mini).

    Gera a GEOMETRIA (alta fidelidade). A textura PBR exige módulos compilados
    (custom_rasterizer/differentiable_renderer) e é aplicada só se disponíveis.
    """
    params = params or {}
    if progress:
        progress(20, f"carregando {cache_key}")
    if cache_key not in _MODELS:
        model_id = os.environ.get("HUNYUAN_MODEL", default_model)
        subfolder = os.environ.get("HUNYUAN_SUBFOLDER", default_subfolder)
        _MODELS[cache_key] = _load_hunyuan_pipeline(model_id, subfolder)
    pipe = _MODELS[cache_key]
    if cuda_available() and hasattr(pipe, "to"):
        pipe.to("cuda")  # a geração anterior com cor pode tê-lo deixado na RAM

    if task == "text_to_3d" or not image_path:
        tmp = str(Path(tempfile.gettempdir()) / "gr3d_t2i.png")
        image_path = text_to_image(prompt, tmp, progress)

    if progress:
        progress(55, "reconstruindo geometria")
    steps = int(params.get("steps") or os.environ.get("HUNYUAN_STEPS", "30"))
    octree = int(params.get("octreeResolution") or params.get("mcResolution")
                 or os.environ.get("HUNYUAN_OCTREE", "256"))
    # Multi-view: o modelo Hunyuan3D-2mv aceita um dict de vistas. As imagens
    # extras chegam em params["imagePaths"] na ordem [frontal, traseira, esq, dir].
    views = params.get("imagePaths") or []
    if cache_key.endswith("-mv"):
        # O modelo multi-view exige um DICT de vistas. Com 1 só imagem, embrulha
        # como {"front": ...} (passar string crua quebra o MVImageProcessor).
        names = ["front", "back", "left", "right"]
        if len(views) > 1:
            image_arg = {names[i]: _cutout(views[i]) for i in range(min(len(views), 4))}
        else:
            image_arg = {"front": _cutout(image_path)} if image_path else image_path
    else:
        image_arg = _cutout(image_path) if image_path else image_path
    call_kwargs = dict(image=image_arg, num_inference_steps=steps,
                       octree_resolution=octree, output_type="trimesh")
    seed = params.get("seed")
    if seed is not None:
        try:
            call_kwargs["generator"] = get_torch().manual_seed(int(seed))
        except Exception:
            pass
    try:
        mesh = pipe(**call_kwargs)[0]
    except TypeError:
        # API mínima (sem os kwargs de qualidade) — preserva o argumento de imagem
        # (o dict de vistas no caminho multi-view; não rebaixa para 1 imagem).
        mesh = pipe(image=image_arg)[0]

    # Quase metade dos triângulos do mini vinha vazia (área zero) no PC do dono.
    try:
        mesh.update_faces(mesh.nondegenerate_faces())
        _tirar_hastes(mesh)
        _tirar_soltos(mesh)
        mesh.remove_unreferenced_vertices()
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] limpeza da malha pulada ({exc}).", flush=True)

    # Cor (opt-in, params{"texture": true}). Se falhar, sai só a forma.
    if params.get("texture", False):
        try:
            cut = image_arg.get("front") if isinstance(image_arg, dict) else image_arg
            if os.environ.get("GERADOR3D_TEXLIBS"):
                # A cor roda em outro processo e chegou a 15,6 de 16 GB com a forma ainda na
                # placa: guarda o modelo de forma na RAM (0,5 s; volta em 0,6 s). Só tirá-lo do
                # cache não basta: algo no hy3dgen ainda o referencia e a VRAM não é devolvida.
                if cuda_available() and hasattr(pipe, "to"):
                    pipe.to("cpu")
                    get_torch().cuda.empty_cache()
            mesh = _paint_isolated(mesh, cut, params, progress, cache_key + ":paint")
        except Exception as exc:  # noqa: BLE001
            print(f"[backends] cor indisponível ({exc}); exportando só a forma.", flush=True)
    _validate_mesh(mesh, cache_key)
    if progress:
        progress(90, "exportando GLB")
    mesh.export(out_path)


def _hunyuan(task, prompt, image_path, out_path, progress, params=None):
    _run_hunyuan("hunyuan", "tencent/Hunyuan3D-2.1", "",
                 task, prompt, image_path, out_path, progress, params)


def _hunyuan_mini(task, prompt, image_path, out_path, progress, params=None):
    # Hunyuan3D-2mini: DiT menor (cabe em ~12-16GB com flashvdm).
    _run_hunyuan("hunyuan-mini", "tencent/Hunyuan3D-2mini", "hunyuan3d-dit-v2-mini",
                 task, prompt, image_path, out_path, progress, params)


def _hunyuan_mini_mv(task, prompt, image_path, out_path, progress, params=None):
    # Hunyuan3D-2mv (multi-view): usa várias vistas (frente/costas/lados) p/ maior
    # fidelidade. O cache_key terminando em "-mv" ativa o caminho de dict de vistas.
    _run_hunyuan("hunyuan-mini-mv",
                 os.environ.get("HUNYUAN_MV_MODEL", "tencent/Hunyuan3D-2mv"),
                 os.environ.get("HUNYUAN_MV_SUBFOLDER", "hunyuan3d-dit-v2-mv"),
                 task, prompt, image_path, out_path, progress, params)


# ──────────────────────────────────────────────────────────────────────────────
# Texturização PBR — Hunyuan3D-Paint (Tencent)
# Aplica material PBR a uma malha (recém-gerada OU enviada/esculpida) a partir de
# uma imagem de referência. https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1
#
# IMPORTANTE (honestidade técnica): a GEOMETRIA do paint exige GPU e módulos
# compilados (custom_rasterizer + differentiable_renderer). O fluxo de CONTROLE
# abaixo (detecção de layout, fallbacks, exportação) é coberto por smoke test sem
# GPU (tests/test_paint.py); a QUALIDADE do resultado é validada em máquina com
# GPU/pesos — não dá para verificar aqui.
# ──────────────────────────────────────────────────────────────────────────────

def _corrigir_pintura(pipe):
    """Corrige a cor do Hunyuan3D-2 sem tocar no repositório deles. Medido no PC do dono
    (personagem azul de roupa escura, 2026-12-24)."""
    recentrar, tirar_luz = pipe.recenter_image, pipe.models["delight_model"]
    # Menos margem: a figura ocupa mais dos 512 px da referência e detalhes finos sobrevivem.
    pipe.recenter_image = lambda imagem, border_ratio=.05: recentrar(imagem, border_ratio)
    pipe.models["delight_model"] = lambda imagem: _tirar_luz(tirar_luz, imagem)
    # A projeção descarta 8 px em volta de cada contorno; com 4 a borda da roupa fica.
    pipe.render.bake_unreliable_kernel_size = 4
    pipe.texture_inpaint = lambda textura, mascara: _preencher_3d(pipe.render, textura, mascara)


def _tirar_luz(tirar_luz, imagem):
    """Tira a luz duas vezes (uma só deixa sombra, que a pintura copia para os lados e a nuca) e
    desfaz dois efeitos colaterais: a pele clareava e a roupa escura ia a quase preto, porque o
    Hunyuan acerta a cor pela média da figura inteira."""
    import cv2
    import numpy as np
    from PIL import Image
    primeira = tirar_luz(imagem)
    original = imagem.convert("RGBA").resize(primeira.size)
    alfa = original.getchannel("A")
    segunda = primeira.convert("RGB")
    segunda.putalpha(alfa)
    s = np.asarray(tirar_luz(segunda).convert("RGB")).astype("float32")
    o = np.asarray(original).astype("float32")[..., :3]
    dentro = np.asarray(alfa) > 250
    if not dentro.any():
        return primeira
    lum = o.mean(2)
    claros = dentro & (lum >= np.median(lum[dentro]))
    # Um ganho só para os três canais, e só para baixo: por canal, ele amarelava a pele de outras fotos.
    s[dentro] *= np.clip(np.median(lum[claros]) / max(np.median(s.mean(2)[claros]), 1), .75, 1)
    # Região escura na foto (abaixo de 35; some até 55) que o Hunyuan não clareou bem (menos de 1,3
    # vez; some até 1,6) não é sombra, é cor escura: fica a cor da foto. Decidido por região
    # (média borrada), porque pixel a pixel manchava a pele.
    def regiao(x):
        return cv2.GaussianBlur(x * dentro, (0, 0), 8) / area
    area = np.maximum(cv2.GaussianBlur(dentro.astype("float32"), (0, 0), 8), 1e-3)
    escuro = regiao(lum)
    subiu = (regiao(s.mean(2)) + 4) / (escuro + 4)
    peso = np.clip((55 - escuro) / 20, 0, 1) * np.clip((1.6 - subiu) / .3, 0, 1) * dentro
    s += peso[..., None] * (o - s)
    return Image.fromarray(s.clip(0, 255).round().astype("uint8"))


def _preencher_3d(render, textura, mascara):
    """Cor dos pontos que nenhuma vista enxerga: a dos pontos vistos mais próximos NA MALHA. O
    original usa os vizinhos no atlas, que podem ser de outra parte do corpo (o risco azul de
    pele na fenda da gola)."""
    import cv2
    import numpy as np
    from scipy.spatial import cKDTree
    torch = get_torch()
    pos = render.uv_feature_map(render.vtx_pos).cpu().numpy()
    malha = render.uv_feature_map(torch.ones_like(render.vtx_pos)).cpu().numpy()[..., 0] > .5
    cor = textura.cpu().numpy()
    visto, falta = malha & (mascara > 0), malha & (mascara == 0)
    if visto.sum() >= 16 and falta.any():
        pontos, cores = pos[visto][::4], cor[visto][::4]  # 1 em 4 basta e a busca fica rápida
        dist, i = cKDTree(pontos).query(pos[falta], k=4, workers=-1)
        peso = 1 / np.maximum(dist, 1e-5)[..., None]
        cor[falta] = (cores[i] * peso).sum(1) / peso.sum(1)
    fora = (~(malha | (mascara > 0))).astype("uint8") * 255
    cor = cv2.inpaint((cor * 255).clip(0, 255).astype("uint8"), fora, 3, cv2.INPAINT_NS)
    return torch.tensor(cor / 255).float().to(textura.device)


def _load_paint_pipeline(params):
    """Carrega o pipeline de TEXTURA (paint) do Hunyuan3D cobrindo os dois layouts
    de repositório, e devolve `(layout, pipe)`:

      - "v21": repo `Hunyuan3D-2.1` → `hy3dpaint/textureGenPipeline.py`
               (PBR completo; opera sobre CAMINHOS de arquivo). Exige
               custom_rasterizer + differentiable_renderer compilados.
      - "v2" : `hy3dgen.texgen.Hunyuan3DPaintPipeline.from_pretrained(...)`
               (Hunyuan3D-2 / 2mini; opera direto sobre a malha trimesh).

    Levanta RuntimeError com instrução clara se nenhum estiver disponível.
    """
    params = params or {}
    _ensure_local_repo_on_path("Hunyuan3D-2.1", "Hunyuan3D-2", "Hunyuan3D-2GP")
    # O paint do 2.1 vive em hy3dpaint/ — precisa estar no sys.path.
    here = Path(__file__).resolve().parent
    for sub in ("Hunyuan3D-2.1/hy3dpaint", "Hunyuan3D-2.1"):
        cand = here / sub
        if cand.exists() and str(cand) not in sys.path:
            sys.path.insert(0, str(cand))

    errors = []
    # 1) Tenta o 2.1 primeiro (PBR completo).
    try:
        from textureGenPipeline import Hunyuan3DPaintPipeline, Hunyuan3DPaintConfig  # type: ignore
        max_views = int(params.get("maxViews") or os.environ.get("HUNYUAN_PAINT_VIEWS", "6"))
        res = int(params.get("textureResolution") or os.environ.get("HUNYUAN_PAINT_RES", "512"))
        try:
            conf = Hunyuan3DPaintConfig(max_views, res)
        except TypeError:
            conf = Hunyuan3DPaintConfig()  # versões que não aceitam args posicionais
        return ("v21", Hunyuan3DPaintPipeline(conf))
    except Exception as exc:  # noqa: BLE001
        errors.append(f"2.1 (hy3dpaint): {exc}")
    # 2) Cai para o 2 / 2mini. O único módulo compilado que a textura do 2 usa é o
    #    custom_rasterizer; sem ele entra o rasterizador em PyTorch (torch_rasterizer.py).
    try:
        import torch_rasterizer
        torch_rasterizer.install()
        from hy3dgen.texgen import Hunyuan3DPaintPipeline  # type: ignore
        model = os.environ.get("HUNYUAN_PAINT_MODEL", "tencent/Hunyuan3D-2")
        pipe = Hunyuan3DPaintPipeline.from_pretrained(model)  # turbo é o padrão deles
        if hasattr(pipe, "render"):
            _corrigir_pintura(pipe)
        return ("v2", pipe)
    except Exception as exc:  # noqa: BLE001
        errors.append(f"2.0 (hy3dgen.texgen): {exc}")

    raise RuntimeError(
        "Hunyuan3D-Paint indisponível. Requer o repositório Hunyuan3D-2.1 (hy3dpaint, "
        "com custom_rasterizer + differentiable_renderer compilados) OU hy3dgen.texgen "
        "(Hunyuan3D-2). Detalhes: " + " | ".join(errors))


_PAINT_CHILD = (
    "import os, sys; "
    "sys.path[:0] = [p for p in (os.environ.pop('GERADOR3D_TEXLIBS', None), os.environ.get('PIP_TARGET'), "
    "os.environ.get('GERADOR3D_WORKER')) if p]; "
    "import backends; backends.texture_mesh(sys.argv[1], sys.argv[2], sys.argv[3], "
    "progress=lambda p, m: print(m, flush=True))")


def _paint_isolated(mesh, image, params, progress, cache_key):
    """Pinta a malha em OUTRO processo do Python. A cor do Hunyuan3D-2 exige diffusers e
    transformers mais novos que os travados para o TripoSR; eles ficam numa pasta à parte
    (GERADOR3D_TEXLIBS) que só esse processo põe na frente. De quebra a VRAM da forma e a da
    cor não se somam para sempre: o processo da cor devolve a dele ao terminar.
    Sem GERADOR3D_TEXLIBS (ambiente de desenvolvimento), pinta no próprio processo."""
    texlibs = os.environ.get("GERADOR3D_TEXLIBS")
    if texlibs is None:
        return paint_texture(mesh, image, params, progress, cache_key=cache_key)
    if not Path(texlibs).is_dir():
        raise RuntimeError("as bibliotecas de cor não estão instaladas; reinstale o Hunyuan3D")
    if isinstance(image, (str, os.PathLike)):
        image = _cutout(image)  # foto com fundo (texture_mesh) manchava a nuca e a roupa
    import shutil
    import subprocess
    import trimesh
    tmp = Path(tempfile.mkdtemp(prefix="gr3d_cor_"))
    try:
        return _paint_child(mesh, image, progress, tmp, trimesh, subprocess)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _paint_child(mesh, image, progress, tmp, trimesh, subprocess):
    ref = tmp / "ref.png"
    if isinstance(image, (str, os.PathLike)):
        ref = Path(image)
    else:
        image.save(ref)
    mesh.export(tmp / "in.glb")
    if progress:
        progress(78, "pintando com as cores da imagem")
    env = dict(os.environ, GERADOR3D_WORKER=str(Path(__file__).resolve().parent))
    done = subprocess.run([sys.executable, "-c", _PAINT_CHILD, str(tmp / "in.glb"), str(ref),
                           str(tmp / "out.glb")], env=env, capture_output=True, text=True,
                          errors="replace")
    print(done.stdout[-2000:], flush=True)
    if done.returncode != 0 or not (tmp / "out.glb").exists():
        raise RuntimeError(done.stderr.strip()[-600:] or f"processo da cor saiu com {done.returncode}")
    return trimesh.load(tmp / "out.glb", force="mesh")


def paint_texture(mesh, image_path, params=None, progress=None, cache_key="paint"):
    """Aplica textura PBR a uma malha `trimesh` usando Hunyuan3D-Paint e a imagem
    de referência. Devolve a malha texturizada (trimesh). O pipeline é cacheado
    por `cache_key`. GPU obrigatória."""
    params = params or {}
    if not image_path:
        raise ValueError("paint_texture requer uma imagem de referência.")
    if progress:
        progress(78, "aplicando textura PBR")
    if cache_key not in _MODELS:
        _MODELS[cache_key] = _load_paint_pipeline(params)
    layout, pipe = _MODELS[cache_key]

    if layout == "v21":
        # A API 2.1 opera sobre arquivos: exporta a malha, pinta, recarrega.
        import trimesh
        tmp_in = str(Path(tempfile.gettempdir()) / "gr3d_paint_in.obj")
        tmp_out = str(Path(tempfile.gettempdir()) / "gr3d_paint_out.obj")
        mesh.export(tmp_in)
        try:
            res = pipe(tmp_in, image_path=image_path, output_mesh_path=tmp_out)
        except TypeError:
            res = pipe(mesh_path=tmp_in, image_path=image_path)  # assinatura alternativa
        out = res if isinstance(res, str) and Path(res).exists() else tmp_out
        return trimesh.load(out, force="mesh")

    # layout "v2": pinta direto na malha. A forma sai com centenas de milhares de triângulos e
    # o desdobramento UV (xatlas) não anda com isso; o exemplo do próprio Hunyuan reduz a 40 mil.
    faces = int(params.get("textureFaces") or os.environ.get("HUNYUAN_PAINT_FACES", "40000"))
    if len(getattr(mesh, "faces", ())) > faces:
        # O trimesh do app (4.0.5) só reduz pelo open3d, que não vem; o fast-simplification vem
        # com as bibliotecas de cor. A malha reduzida pode deixar de ser estanque.
        import fast_simplification
        import trimesh
        verts, tris = fast_simplification.simplify(mesh.vertices, mesh.faces, target_count=faces)
        mesh = trimesh.Trimesh(verts, tris)
    return pipe(mesh, image=image_path)


def texture_mesh(mesh_path, image_path, out_path, progress=None, params=None):
    """Texturiza uma malha EXISTENTE (rosto esculpido/enviado) com Hunyuan3D-Paint
    a partir de uma imagem de referência, e grava o .glb texturizado em out_path.

    É o caminho alinhado à filosofia do projeto: não regerar a forma — só *fabricar*
    a aparência (material PBR) sobre a geometria que o usuário já tem."""
    params = params or {}
    if progress:
        progress(20, "carregando malha")
    import trimesh
    mesh = trimesh.load(mesh_path, force="mesh")
    mesh = _paint_isolated(mesh, image_path, params, progress, "paint")
    if progress:
        progress(90, "exportando GLB")
    mesh.export(out_path)


_BACKENDS = {
    "triposr": _triposr,
    "trellis": _trellis,
    "hunyuan": _hunyuan,
    "hunyuan-mini": _hunyuan_mini,
    "hunyuan-mini-mv": _hunyuan_mini_mv,
}


def generate(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    """Dispatcher: roda o backend escolhido para produzir out_path (.glb)."""
    fn = _BACKENDS.get((backend_name or "triposr").lower())
    if fn is None:
        raise ValueError(
            f"Backend '{backend_name}' desconhecido. "
            f"Opções: {', '.join(_BACKENDS)}."
        )
    fn(task, prompt, image_path, out_path, progress, params or {})
