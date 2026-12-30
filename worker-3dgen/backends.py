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

import math
import os
import sys
import tempfile
import threading
from pathlib import Path

# O alocador do torch no Windows guarda para si o que é liberado: o motor prendia 9 GB com o modelo de forma já
# fora de uso e a pintura ficava sem memória. Assim ele devolve na hora. Vale só se posto antes de importar o torch.
os.environ.setdefault("MIMALLOC_PURGE_DELAY", "0")
os.environ.setdefault("MIMALLOC_ARENA_EAGER_COMMIT", "0")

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


# Os mesmos pesos em outro formato, que nada aqui abre: 7,5 dos 25,5 GB que a primeira geração com cor baixava.
REPETIDOS = ["hunyuan3d-dit-v2-mini*/*.ckpt", "hunyuan3d-dit-v2-mv*/*.ckpt", "hunyuan3d-vae-v2-*/*.ckpt", "hunyuan3d-paint-v2-0*/unet/*.safetensors"]


def _modelo_do_disco():
    """Sem rede (ou com antivírus que troca o certificado do huggingface.co), abre o modelo já baixado.

    O huggingface_hub consulta o site mesmo com tudo no disco, e qualquer falha derrubava a geração."""
    try:
        import huggingface_hub as hub
    except ImportError:
        return
    def com_disco(baixar, fora):
        def tentar(*args, **kwargs):
            kwargs = {**fora, **kwargs}
            try:
                return baixar(*args, **kwargs)
            except Exception as erro:  # noqa: BLE001
                try:
                    achado = Path(baixar(*args, **{**kwargs, "local_files_only": True}))
                except Exception:  # noqa: BLE001
                    raise erro
                padroes = kwargs.get("allow_patterns") or []
                if not achado.exists() or not all(any(achado.glob(q)) for q in padroes):
                    raise  # nunca foi baixado: vale o erro da rede
                print(f"[engine] sem acesso ao huggingface.co ({type(erro).__name__}); usando o modelo do disco.")
                return str(achado)
        tentar.com_disco = True
        return tentar
    for nome in ("snapshot_download", "hf_hub_download"):
        if not hasattr(getattr(hub, nome), "com_disco"):
            fora = {"ignore_patterns": REPETIDOS} if nome == "snapshot_download" else {}
            setattr(hub, nome, com_disco(getattr(hub, nome), fora))


def _ensure_local_repo_on_path(*names):
    """Adiciona repositórios clonados localmente (ex.: TripoSR) ao sys.path, para
    que `from tsr.system import TSR` funcione após o setup. Procura primeiro no
    diretório de dados GRAVÁVEL (GR3D_GEN_REPOS, ex.: %APPDATA%/Gerador3D/repos —
    onde o app empacotado extrai), depois ao lado deste arquivo (modo dev)."""
    _modelo_do_disco()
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
        "minVramGb": 8,  # medido com a memória cortada em 7 e em 5,3 GB: forma e cor passam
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
    if vram_gb >= 7.5:  # placa de 8 GB se anuncia com um pouco menos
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

def _cutout(image_path, gama=None, olho=None):
    """Imagem recortada do fundo (RGBA) para o Hunyuan, que não remove o fundo sozinho: com
    fundo liso ele esculpia uma parede em volta da cabeça. Se o recorte falhar, segue o caminho
    do arquivo e avisa no registro."""
    try:
        from PIL import Image
        imagem = Image.open(image_path)
        corte = _recortar(imagem)
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] fundo nao removido ({exc}); usando a imagem como veio.", flush=True)
        return image_path
    try:
        if olho is not None and corte is not imagem:
            corte = _conferir_corte(corte, imagem, olho)
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] recorte nao conferido ({exc}).", flush=True)
    return _clarear(corte, gama)


def _fundo_liso(x, figura):
    """Sobra de fundo liso presa à figura: a sombra do pé da foto escurece o fundo além do limite de cor e virava
    bloco ou placa no 3D. Cresce do fundo certo para dentro só por passo pequeno de cor, sem mudar de tom."""
    import cv2
    import numpy as np
    lab = cv2.cvtColor(cv2.GaussianBlur(x, (0, 0), 2), cv2.COLOR_RGB2LAB).astype("float32")
    meio = np.median(lab[~figura], 0)
    passo = np.max([np.abs(cv2.Sobel(lab, cv2.CV_32F, *d, ksize=3)).max(2) / 8 for d in ((1, 0), (0, 1))], 0)
    liso = (passo < 2) & (np.abs(lab[..., 1:] - meio[1:]).max(2) < 5) & (np.abs(lab[..., 0] - meio[0]) < 90)
    _, lb = cv2.connectedComponents(liso.astype("uint8"), connectivity=4)
    certo = cv2.erode((~figura).astype("uint8"), np.ones((9, 9), "uint8")) > 0
    vivos = np.unique(lb[certo & liso])
    sobra = np.isin(lb, vivos[vivos > 0]) & figura
    return cv2.dilate(cv2.morphologyEx(sobra.astype("uint8"), cv2.MORPH_OPEN, np.ones((5, 5), "uint8")),
                      np.ones((3, 3), "uint8")) > 0


def _olho_do_gerador(pipe):
    """A rede de visão (DINOv2) que o gerador de forma já traz na placa, ou None."""
    rede = getattr(getattr(getattr(pipe, "conditioner", None), "main_image_encoder", None), "model", None)
    return rede if hasattr(rede, "encoder") else None


def _parece_figura(olho, rgb, alfa, vistas=2, camada=23):
    """De 0 a 1, em grade: quanto cada pedaço da foto parece a figura e não o fundo, pela rede de visão. Os exemplos
    vêm do próprio recorte. Num busto ele costuma perder um ombro inteiro, que viraria exemplo de fundo: ali
    só a metade de cima da figura ensina o que é fundo."""
    import numpy as np
    import torch
    import torch.nn.functional as F
    lado, p = 518, next(olho.parameters())
    foto = torch.from_numpy(np.asarray(rgb.resize((lado * vistas, lado * vistas), 3)).copy()).to(p.device).permute(2, 0, 1) / 255
    media, desvio = (torch.tensor(v, device=p.device).view(3, 1, 1) for v in ([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]))
    foto = (foto - media) / desvio
    with torch.inference_mode():
        partes = [olho(foto[None, :, y * lado:(y + 1) * lado, x * lado:(x + 1) * lado].to(p.dtype),
                       output_hidden_states=True).hidden_states[camada][0, 1:].float()
                  for y in range(vistas) for x in range(vistas)]
        g = lado // 14
        t = torch.cat([torch.cat([partes[y * vistas + x].view(g, g, -1) for x in range(vistas)], 1) for y in range(vistas)])
        t = F.normalize(F.avg_pool2d(F.normalize(t, dim=-1).permute(2, 0, 1)[None], 3, 1, 1)[0].permute(1, 2, 0), dim=-1)
        n = g * vistas
        a = F.adaptive_avg_pool2d(torch.from_numpy(alfa.copy())[None, None].float().to(p.device), n)[0, 0]
        linhas = (a > .5).any(1).nonzero().flatten()
        if not len(linhas):
            return None
        topo, pe = int(linhas.min()), int(linhas.max())
        limite = (topo + pe) / 2 if pe >= n - 3 else n
        longe = F.max_pool2d((a > .05).float()[None, None], 5, 1, 2)[0, 0] < .5
        longe &= torch.arange(n, device=p.device)[:, None] < limite
        # Fundo liso (no alto e nos lados até 60% da foto): o que não tem a cor dele não ensina o que é fundo. Um orc
        # sem a mandíbula e o corpo no primeiro recorte ficava sem eles: o corpo apagado virava exemplo de fundo.
        cor = np.asarray(rgb.resize((n, n), 4)).astype(float)
        f, y = max(1, n // 25), round(.6 * n)
        dista = np.abs(cor - np.median(cor[:f].reshape(-1, 3), 0)).max(2)
        liso = min((q < 45).mean() for q in (dista[:f], dista[:y, :f], dista[:y, -f:])) > .9
        if liso:
            longe &= torch.from_numpy(dista < 45).to(p.device)
        v, figura = t.reshape(n * n, -1), a.flatten() > .95
        if int(figura.sum()) < 50 or int(longe.sum()) < 50:
            return None
        nota = [(v @ v[q].T).topk(8, 1).values.mean(1) for q in (figura, longe.flatten())]
        nota = torch.sigmoid((nota[0] - nota[1]) / .04).view(n, n).cpu().numpy()
        # E o que está muito longe da cor dele é figura, mesmo sem parecer com ela (capa lisa sob um rosto peludo).
        return np.where(dista > 110, np.maximum(nota, .8), nota) if liso else nota


def _conferir_corte(corte, foto, olho, outra=True):
    """O recorte apagava ombro, peito e cabelo escuro e deixava pedaço de fundo (bloco ao lado do ombro, placa no pé).
    Onde a rede de visão discorda dele com folga, o contorno é refeito pela cor; no resto o recorte fica como veio."""
    import cv2
    import numpy as np
    from PIL import Image
    from scipy.spatial import cKDTree
    # A cor vem da foto: no recorte ela já está preta onde foi apagada.
    foto = foto.convert("RGB")
    rgb = foto.copy()
    rgb.thumbnail((1024, 1024))
    alfa = np.asarray(corte.getchannel("A").resize(rgb.size, Image.BILINEAR)).astype("float32") / 255
    h, w = alfa.shape
    nota = _parece_figura(olho, rgb, alfa)
    if nota is None:
        return corte
    casa = max(h, w) / nota.shape[0]
    disco = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * round(r) + 1,) * 2)
    nota = cv2.resize(nota, (w, h), interpolation=cv2.INTER_LINEAR)
    # Figura é uma peça só: tira ilha e tapa furo cercado por ela (ou por ela e a borda de baixo).
    sim = (nota > .5).astype("uint8")
    n, lb, st, _ = cv2.connectedComponentsWithStats(sim)
    if n < 2:
        return corte
    sim = (lb == 1 + st[1:, cv2.CC_STAT_AREA].argmax()).astype("uint8")
    n, lb = cv2.connectedComponents(1 - sim, connectivity=4)
    aberto = set(lb[0]) | set(lb[:, 0]) | set(lb[:, -1])
    miudo = np.bincount(lb.ravel()) < .02 * h * w
    sim[(sim == 0) & miudo[lb] & ~np.isin(lb, list(aberto))] = 1
    velho = alfa > .5
    if (velho & (sim > 0)).sum() < .6 * velho.sum():
        return corte  # as duas leituras não falam da mesma figura
    dentro = cv2.erode(sim, disco(1.5 * casa), borderValue=1) > 0
    fora = cv2.dilate(sim, disco(1.5 * casa), borderValue=0) == 0
    erro = (dentro & (alfa < .9)) | (fora & (alfa > .1))
    erro = cv2.morphologyEx(erro.astype("uint8"), cv2.MORPH_OPEN, disco(.4 * casa))
    zona = cv2.dilate(erro, disco(4 * casa)) > 0
    mk = np.where(sim > 0, cv2.GC_PR_FGD, cv2.GC_PR_BGD).astype("uint8")
    mk[~zona] = np.where(alfa[~zona] > .5, cv2.GC_FGD, cv2.GC_BGD)
    mk[dentro], mk[fora] = cv2.GC_FGD, cv2.GC_BGD
    cv2.grabCut(cv2.cvtColor(np.asarray(rgb), cv2.COLOR_RGB2BGR), mk, None, np.zeros((1, 65)), np.zeros((1, 65)), 5,
                cv2.GC_INIT_WITH_MASK)
    cor = ((mk == cv2.GC_FGD) | (mk == cv2.GC_PR_FGD)).astype("uint8")
    cor = cv2.morphologyEx(cor, cv2.MORPH_OPEN, disco(1))
    # Só vale a troca que a cor confirma: mancha grande que lembra mais a figura do que o fundo (ou o contrário, para
    # a sobra de fundo). Sem isso entrava mato, parede e fumaça junto do ombro.
    lab = cv2.cvtColor(np.asarray(rgb), cv2.COLOR_RGB2LAB).astype("float32")
    certo = [lab[m][::max(1, int(m.sum()) // 6000)] for m in ((alfa > .95) & dentro, (alfa < .05) & fora)]
    if min(map(len, certo)) < 50:
        return corte
    # Cada ponto tem mais a cor da figura ou a do fundo? `voto` é a média da vizinhança dele, de 0 a 1.
    pouco = cv2.resize(lab, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA)
    longe = [cKDTree(r).query(pouco.reshape(-1, 3), k=5, workers=-1)[0].mean(1) for r in certo]
    ponto = (longe[0] < longe[1]).astype("float32").reshape(pouco.shape[:2])
    ponto, voto = (cv2.resize(x, (w, h), interpolation=cv2.INTER_LINEAR)
                   for x in (ponto, cv2.GaussianBlur(ponto, (0, 0), casa / 4)))
    troca = np.zeros((h, w), "uint8")
    sobra = cv2.morphologyEx(((sim == 0) & velho).astype("uint8"), cv2.MORPH_OPEN, disco(2))
    for entra, mancha in ((True, zona & (cor > 0) & (alfa < .9)), (False, sobra)):
        n, lb, st, _ = cv2.connectedComponentsWithStats(np.asarray(mancha, "uint8"))
        for k in range(1, n):
            parte = st[k, cv2.CC_STAT_AREA] / velho.sum()
            if parte < .0015:
                continue
            m = lb == k
            figura = float(ponto[m].mean())
            duvida = float(alfa[m].mean()) > .2  # o primeiro recorte já hesitava ali
            if (parte >= .02 and figura > .6 or duvida and parte >= .003 and figura > .4) if entra else figura < .4:
                # Fundo certo que veio junto com a mancha (o vão entre o braço e o corpo) continua fora.
                troca[m & ((voto > .4) | (alfa > .2)) if entra else m] = 1
    if not troca.any():
        return corte
    novo = np.where(troca > 0, 1 - sobra.astype("float32"), alfa)
    beira = cv2.dilate(troca, disco(3)) > 0
    novo = np.where(beira, cv2.GaussianBlur(novo, (3, 3), 0), novo)
    refeito = float(np.abs(novo - alfa).sum()) / float(velho.sum())
    print(f"[backends] recorte: {100 * refeito:.1f}% refeito.", flush=True)
    saida = foto.copy()
    saida.putalpha(Image.fromarray((novo * 255).round().astype("uint8")).resize(corte.size, Image.BILINEAR))
    # Faltava muito: os exemplos eram fracos. Com os de agora, uma segunda leitura acha o resto (os ombros do orc).
    return _conferir_corte(saida, foto, olho, False) if outra and refeito > .2 else saida


def _firmar(rgb, puro):
    """Ombro e roupa escuros saíam meio transparentes do rembg e a forma os perdia. Quando mais de 5% da
    figura fica nesse meio-termo, ele olha de novo a imagem clareada e vale o que viu melhor. Recorte
    decidido não passa por aqui: num fundo preto a segunda olhada traria um contorno escuro."""
    import numpy as np
    import rembg
    from PIL import Image
    alfa = np.asarray(puro.getchannel("A"))
    if ((alfa > 30) & (alfa <= 200)).sum() <= .05 * (alfa > 30).sum():
        return puro
    for gama in (.6, .4):
        clara = rgb.point([round(255 * (i / 255) ** gama) for i in range(256)] * 3)
        alfa = np.maximum(alfa, np.asarray(rembg.remove(clara, session=_get_rembg_session()).getchannel("A")))
    puro.putalpha(Image.fromarray(alfa))
    return puro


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
    puro = _firmar(rgb, rembg.remove(rgb, session=_get_rembg_session()))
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
    a[_fundo_liso(x, a > 0) & (alfa <= 240)] = 0  # testa cinza em fundo cinza saía furada
    rgb.putalpha(Image.fromarray(cv2.GaussianBlur(a * 255, (3, 3), 0)).resize(rgb.size, Image.BILINEAR))
    return rgb


def _gama(figura):
    """Quanto clarear uma figura tirada de cena escura; 1 = nada. No escuro a pintura vira uma mancha
    e o rosto não é achado. Mede só a cabeça (55% de cima) e só as partes claras dela (percentil 90):
    pele ou pelo escuro bem iluminado tem brilho e fica como está."""
    import numpy as np
    if figura.mode != "RGBA":
        return 1.
    x = np.asarray(figura)
    dentro = x[..., 3] > 240
    if dentro.sum() < 100:
        return 1.
    linhas = np.flatnonzero(dentro.any(1))
    corte = linhas[0] + int(.55 * (linhas[-1] - linhas[0])) + 1
    claro = max(float(np.percentile((x[:corte, :, :3] @ [.299, .587, .114])[dentro[:corte]], 90)), 1)
    # Sobe até 150, com piso de 0,7: com 0,5 um gato preto virava cinza.
    return 1. if claro >= 125 else max(.7, float(np.log(150 / 255) / np.log(claro / 255)))


def _clarear(figura, gama=None):
    """Clareia sem mudar o matiz. Foto extra recebe a `gama` da frontal: medida sozinha, uma nuca de
    cabelo preto pareceria cena escura."""
    import numpy as np
    from PIL import Image
    gama = gama or _gama(figura)
    if gama >= 1:
        return figura
    x = np.array(figura.convert("RGBA"))
    cor = x[..., :3].astype("float32")
    luz = np.maximum(cor @ np.float32([.299, .587, .114]), 1)
    # O mesmo ganho nos três canais; para antes de um canal estourar, e no quase preto não passa de 1,6:
    # mais que isso acendia a sombra azulada da cena na barba preta.
    ganho = np.minimum(np.minimum((luz / 255) ** (gama - 1), 255 / np.maximum(cor.max(2), 1)), 1.6)
    x[..., :3] = (cor * ganho[..., None]).round().clip(0, 255)
    print(f"[backends] imagem escura clareada (gama {gama:.2f})", flush=True)
    return Image.fromarray(x)


def _gama_da_foto(foto):
    try:
        from PIL import Image
        return _gama(_recortar(Image.open(foto)))
    except Exception:  # noqa: BLE001 - quem usa a foto avisa do erro
        return 1.


def _encher(volume, nivel=0.0, faltam=2, aberto=.33):
    """A rede entrega muita cabeça oca: uma casca de 2 ou 3 voxels, que onde afina vira furo e mostra o avesso
    e a gengiva (7 de 8 bustos no PC do dono), e metade das faces da pintura ia para o lado de dentro. Aqui o oco
    vira maciço: é dentro o ponto que encontra casca em quase todas as 17 direções que não descem (o busto é
    aberto embaixo). O que se vê por fora fica como a rede fez."""
    import numpy as np
    from scipy import ndimage
    casca = volume > nivel  # nan, longe da superfície, dá falso
    quantas = np.zeros(casca.shape, "int8")
    for passo in np.ndindex(3, 2, 3):
        passo = (passo[0] - 1, passo[1], passo[2] - 1)
        if not any(passo):
            continue
        eixo = next(i for i in range(3) if passo[i])  # anda fatia a fatia neste eixo, levando o que já viu
        fatias, soma = np.moveaxis(casca, eixo, 0), np.moveaxis(quantas, eixo, 0)
        lado = [p for i, p in enumerate(passo) if i != eixo]
        para = tuple(slice(max(0, -d), n - max(0, d)) for d, n in zip(lado, fatias.shape[1:]))
        de = tuple(slice(max(0, d), n - max(0, -d)) for d, n in zip(lado, fatias.shape[1:]))
        viu = np.zeros(fatias.shape[1:], bool)
        for i in range(len(fatias))[::-passo[eixo]]:
            antes, viu = viu, fatias[i].copy()
            viu[para] |= antes[de]
            soma[i] += viu
    dentro = quantas >= 17 - faltam
    # Pelo furo passa uma linha fina que não acha casca: a vizinhança decide por ela.
    cheio = ndimage.uniform_filter((dentro | casca).astype("float32"), 9)
    dentro |= (cheio > .5) & (quantas >= 15 - faltam)
    dentro &= ~casca
    # Copo, gaiola ou cesto também cercam quase tudo, mas de algum lado se vê o oco: ficam como estão.
    rotulo, n = ndimage.label(dentro)
    if not n:
        return volume
    exposto = np.zeros(n + 1)
    for eixo, volta in ((0, 1), (0, -1), (1, -1), (2, 1), (2, -1)):
        r, c = (np.moveaxis(v, eixo, 0)[::volta] for v in (rotulo, casca))
        primeiro = r.astype(bool).argmax(0)[None]
        qual = np.take_along_axis(r, primeiro, 0)[0]
        livre = ~np.take_along_axis(np.logical_or.accumulate(c, 0), primeiro, 0)[0]
        todos = np.maximum(np.bincount(qual.ravel(), minlength=n + 1), 1)
        exposto = np.maximum(exposto, np.bincount(qual[livre], minlength=n + 1) / todos)
    dentro &= (exposto <= aberto)[rotulo]
    maior = int(np.bincount(rotulo[rotulo > 0]).argmax())
    print(f"[backends] interior preenchido: {int(dentro.sum())} voxels (exposto {exposto[maior]:.2f}).", flush=True)
    solido = ndimage.binary_fill_holes(dentro | casca)
    novo = np.where(np.isnan(volume), np.float32(-1), volume)
    # A borda de um furo tapado sai lisa, e não em degraus.
    liso = 2 * ndimage.gaussian_filter(solido.astype("float32"), 1) - 1
    return np.where(solido & ~casca, np.maximum(liso, .02), novo)


def _macico(pipe):
    """Faz o gerador de forma passar o volume por _encher antes de virar malha."""
    extrator = getattr(getattr(pipe, "vae", None), "surface_extractor", None)
    if extrator is None or not hasattr(extrator, "run"):
        return
    original = extrator.run

    def run(volume, *, mc_level, **kwargs):
        try:
            volume = get_torch().from_numpy(_encher(volume.float().cpu().numpy(), mc_level))
        except Exception as exc:  # noqa: BLE001
            print(f"[backends] interior não preenchido ({exc}).", flush=True)
        return original(volume, mc_level=mc_level, **kwargs)
    extrator.run = run


def _folgar(pipe):
    """Em placa pequena, guarda na RAM as redes que já acabaram enquanto a forma vira malha: com 5,3 GB livres,
    2 de 4 formas não cabiam e saíam do TripoSR. A malha é a mesma."""
    torch = get_torch()
    if not cuda_available() or gpu_info().get("vramGb", 0) >= 10 or not hasattr(getattr(pipe, "vae", None), "latents2mesh"):
        return
    original = pipe.vae.latents2mesh

    def latents2mesh(*args, **kwargs):
        partes = [p for p in (getattr(pipe, "model", None), getattr(pipe, "conditioner", None)) if isinstance(p, torch.nn.Module)]
        for p in partes:
            p.to("cpu")
        torch.cuda.empty_cache()
        try:
            return original(*args, **kwargs)
        finally:
            torch.cuda.empty_cache()
            for p in partes:
                p.to("cuda")
    pipe.vae.latents2mesh = latents2mesh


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
    _macico(pipe)
    _folgar(pipe)
    return pipe


def _tirar_hastes(mesh):
    """Tira os poucos triângulos gigantes que às vezes ligam pontos distantes (hastes finas da
    mão ao pé; 8 de 16 formas no PC do dono, conforme a semente). No marching cubes nenhuma
    aresta passa da diagonal de um voxel; as defeituosas passaram de 3 vezes o percentil 99.
    Deixa furos no lugar, que _tapar_furos fecha."""
    import numpy as np
    tri = mesh.triangles
    aresta = np.linalg.norm(tri - np.roll(tri, 1, axis=1), axis=2).max(axis=1)
    mesh.update_faces(aresta <= 3 * np.quantile(aresta, .99))


def _tirar_soltos(mesh, minimo=.01):
    """Tira os pedaços soltos com menos de 1% das faces (15 de 16 formas no PC do dono tinham de
    1 a 8, flutuando). Peça solta de verdade e muito pequena, como um brinco, também sai. Até 5% sai se for uma
    folha: uma lasca ao lado da orelha tinha 4% da espessura do corpo, e as pontas soltas de um chifre, 15% ou mais."""
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    e, n = mesh.edges, len(mesh.vertices)
    _, rotulo = connected_components(
        coo_matrix((np.ones(len(e), "int8"), (e[:, 0], e[:, 1])), (n, n)), directed=False)
    da_face = rotulo[mesh.faces[:, 0]]
    parte = np.bincount(da_face) / len(da_face)
    a, b, c = np.asarray(mesh.vertices, "float64")[mesh.faces].transpose(1, 0, 2)
    normal = np.cross(b - a, c - a)
    area = np.bincount(da_face, np.linalg.norm(normal, axis=1)) / 2
    volume = np.abs(np.bincount(da_face, (a * normal).sum(1))) / 6
    folha = (parte < .05) & (volume * area.sum() < .1 * area * volume.sum())
    mesh.update_faces(((parte >= minimo) & ~folha)[da_face])


def _tapar_furos(mesh):
    """Fecha os furos que a limpeza deixa (3 de 30 formas saíam abertas, e o busto do Papai Noel com 130
    arestas soltas): cada contorno solto ganha um leque de triângulos até o seu centro."""
    import numpy as np
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    verts, faces = np.asarray(mesh.vertices), np.asarray(mesh.faces)
    lados = faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    _, qual, vezes = np.unique(np.sort(lados, 1), axis=0, return_inverse=True, return_counts=True)
    solta = lados[vezes[qual.reshape(-1)] == 1]
    if not len(solta) or len(solta) > .02 * len(faces):  # muita aresta solta: não é furo, é malha sem solda
        return
    pontos, onde = np.unique(solta, return_inverse=True)
    a, b = onde.reshape(-1, 2).T
    quantos, furo = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(pontos),) * 2), directed=False)
    centro = np.stack([np.bincount(furo, verts[pontos, i]) for i in range(3)], 1) / np.bincount(furo)[:, None]
    leque = np.stack([solta[:, 1], solta[:, 0], len(verts) + furo[a]], 1)
    mesh.vertices, mesh.faces = np.vstack([verts, centro]), np.vstack([faces, leque])


def _sem_dobras(verts, faces):
    """A redução deixa faces dobradas uma sobre a outra (os mesmos três pontos) e arestas com quatro
    faces, onde duas superfícies se tocam. Tira as dobras aos pares e junta num ponto só as pontas dessas
    arestas: o número de faces por aresta continua par, então malha fechada continua fechada."""
    import numpy as np
    verts, faces = np.array(verts), np.asarray(faces, "int64")
    for _ in range(20):
        faces = faces[(faces != np.roll(faces, 1, axis=1)).all(1)]
        _, qual, vezes = np.unique(np.sort(faces, 1), axis=0, return_inverse=True, return_counts=True)
        qual = qual.reshape(-1)
        ordem = np.argsort(qual, kind="stable")
        inicio = np.concatenate([[0], np.cumsum(vezes)[:-1]])
        posto = np.empty(len(faces), "int64")
        posto[ordem] = np.arange(len(faces)) - inicio[qual[ordem]]
        faces = faces[posto < vezes[qual] % 2]
        arestas, vezes = np.unique(np.sort(faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1), axis=0, return_counts=True)
        ruins = arestas[vezes > 2]
        if not len(ruins):
            break
        novo, usados = np.arange(len(verts)), set()
        for a, b in ruins.tolist():
            if a not in usados and b not in usados:
                verts[a], novo[b] = (verts[a] + verts[b]) / 2, a
                usados |= {a, b}
        faces = novo[faces]
    return verts, faces


PINTURA_GB = 20  # memória virtual que a pintura chega a pedir, com folga (medido: 16)


def _memoria_livre_gb():
    """Memória virtual (RAM + arquivo de paginação) que o Windows ainda pode entregar. Infinita onde não dá para saber."""
    try:
        import ctypes

        class Estado(ctypes.Structure):
            _fields_ = [("tamanho", ctypes.c_ulong), ("uso", ctypes.c_ulong)] + [
                (n, ctypes.c_ulonglong) for n in ("ram", "ram_livre", "total", "livre", "virtual", "virtual_livre", "extra")]
        estado = Estado(tamanho=ctypes.sizeof(Estado))
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(estado)):
            return estado.livre / 2 ** 30
    except (AttributeError, OSError):
        pass
    return math.inf


def _soltar(pipe):
    """Devolve os pesos de um pipeline mesmo que alguém ainda o referencie (o hy3dgen guarda referência)."""
    import gc
    torch = get_torch()
    partes = getattr(pipe, "components", None) or vars(pipe)
    for parte in list(partes.values()):
        if isinstance(parte, torch.nn.Module):
            parte.to("meta")
    gc.collect()
    torch.cuda.empty_cache()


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
    olho = _olho_do_gerador(pipe)
    if cache_key.endswith("-mv"):
        # O modelo multi-view exige um DICT de vistas. Com 1 só imagem, embrulha
        # como {"front": ...} (passar string crua quebra o MVImageProcessor).
        names = ["front", "back", "left", "right"]
        if len(views) > 1:
            gama = _gama_da_foto(views[0])
            image_arg = {names[i]: _cutout(views[i], gama, olho) for i in range(min(len(views), 4))}
        else:
            image_arg = {"front": _cutout(image_path, olho=olho)} if image_path else image_path
    else:
        image_arg = _cutout(image_path, olho=olho) if image_path else image_path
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
        _tapar_furos(mesh)
        mesh.remove_unreferenced_vertices()
    except Exception as exc:  # noqa: BLE001
        print(f"[backends] limpeza da malha pulada ({exc}).", flush=True)

    # Cor (opt-in, params{"texture": true}). Se falhar, sai só a forma, com aviso.
    aviso = None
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
                    # PC apertado: melhor recarregar na próxima (uns 14 s) do que a pintura ir para o
                    # disco (de 1 para mais de 3 minutos) ou o motor cair por falta de memória.
                    if _memoria_livre_gb() < PINTURA_GB:
                        _MODELS.pop(cache_key, None)
                        _soltar(pipe)
            params = {**params, "fotosExtras": _fotos_extras(views, params.get("imageSides"))}
            mesh = _paint_isolated(mesh, cut, params, progress, cache_key + ":paint")
        except Exception as exc:  # noqa: BLE001
            print(f"[backends] cor indisponível ({exc}); exportando só a forma.", flush=True)
            aviso = f"A pintura falhou e o modelo saiu só com a forma, sem cor. Gerar de novo pode resolver. Detalhe: {str(exc)[-200:]}"
    _validate_mesh(mesh, cache_key)
    if progress:
        progress(90, "exportando GLB")
    _sem_metal(mesh).export(out_path)
    return aviso


def _hunyuan(task, prompt, image_path, out_path, progress, params=None):
    return _run_hunyuan("hunyuan", "tencent/Hunyuan3D-2.1", "",
                        task, prompt, image_path, out_path, progress, params)


def _hunyuan_mini(task, prompt, image_path, out_path, progress, params=None):
    # Hunyuan3D-2mini: DiT menor (cabe em ~12-16GB com flashvdm).
    return _run_hunyuan("hunyuan-mini", "tencent/Hunyuan3D-2mini", "hunyuan3d-dit-v2-mini",
                        task, prompt, image_path, out_path, progress, params)


def _hunyuan_mini_mv(task, prompt, image_path, out_path, progress, params=None):
    # Hunyuan3D-2mv (multi-view): usa várias vistas (frente/costas/lados) p/ maior
    # fidelidade. O cache_key terminando em "-mv" ativa o caminho de dict de vistas.
    return _run_hunyuan("hunyuan-mini-mv",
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

def _um_modelo_por_vez(modulo):
    """A pintura usa dois modelos, um depois do outro, e o Hunyuan carrega os dois de saída. Aqui cada um
    entra quando é chamado e sai quando acaba. O resultado é o mesmo, ponto a ponto."""
    def carregar(pintura):
        vivo = {}

        def luz(imagem):
            if "luz" not in vivo:
                vivo["luz"] = modulo.Light_Shadow_Remover(pintura.config)
            return vivo["luz"](imagem)

        def vistas(*args, **kwargs):
            if "luz" in vivo:
                _soltar(vivo.pop("luz").pipeline)
            # O pintor é montado em precisão cheia e só depois cortado ao meio, com os pesos em memória duas
            # vezes: pico de 20 GB. Montado já em meia precisão (a mesma em que ele roda), são 16 GB.
            torch = get_torch()
            cheia = torch.get_default_dtype()
            torch.set_default_dtype(torch.float16)
            try:
                pintor = modulo.Multiview_Diffusion_Net(pintura.config)
            finally:
                torch.set_default_dtype(cheia)
            # As seis vistas passam pela última rede uma por vez: juntas, faltava memória numa placa de 8 GB e o modelo saía sem cor.
            if hasattr(getattr(pintor.pipeline, "vae", None), "enable_slicing"):
                pintor.pipeline.vae.enable_slicing()
            try:
                return pintor(*args, **kwargs)
            finally:
                _soltar(pintor.pipeline)

        pintura.models.update(delight_model=luz, multiview_model=vistas)

    modulo.Hunyuan3DPaintPipeline.load_models = carregar


def _corrigir_pintura(pipe):
    """Corrige a cor do Hunyuan3D-2 sem tocar no repositório deles. Medido no PC do dono
    (personagem azul de roupa escura, 2026-12-24)."""
    recentrar, tirar_luz = pipe.recenter_image, pipe.models["delight_model"]
    # Menos margem: a figura ocupa mais dos 512 px da referência e detalhes finos sobrevivem.
    # Guarda a foto recentrada: é ela que volta por cima da pintura no fim.
    guardada = {}
    atlas = getattr(pipe.render, "texture_size", None)

    def recentrar_e_guardar(imagem, border_ratio=.05):
        pipe.render.texture_size = atlas  # a projeção pode ter aumentado na pintura anterior
        guardada["foto"] = recentrar(imagem, border_ratio)
        return guardada["foto"]

    def terminar(textura, mascara):
        textura = _preencher_3d(pipe.render, textura, mascara)
        if os.environ.get("HUNYUAN_PAINT_PHOTO", "1") == "0":
            return textura
        try:
            textura, aviso = _projetar_foto(pipe.render, textura, guardada.get("foto"),
                                            extras=getattr(pipe, "fotos_extras", ()))
        except Exception as exc:  # noqa: BLE001 - a pintura já está pronta; a foto é um extra
            aviso = f"falha ao projetar a foto, fica a pintura: {exc}"
        print("[cor]", aviso, flush=True)
        return textura

    pipe.recenter_image = recentrar_e_guardar
    pipe.models["delight_model"] = lambda imagem: _tirar_luz(tirar_luz, imagem)
    # A projeção descarta 8 px em volta de cada contorno; com 4 a borda da roupa fica.
    pipe.render.bake_unreliable_kernel_size = 4
    pipe.texture_inpaint = terminar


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


def _projetar_foto(render, textura, foto, minimo=.85, extras=()):
    """A foto principal por cima da pintura e, depois, as `extras`: pares (foto recortada, lado), com lado
    "back", "left", "right" ou None (descobre sozinho). Cada extra só entra se o ângulo dela for claro.
    Onde duas cobrem o mesmo ponto fica a que o vê mais de frente, e a anterior ganha os empates.
    Devolve a textura e um texto do que fez."""
    textura, aviso, coberto = _projetar_uma(render, textura, foto, minimo)
    for i, (extra, lado) in enumerate(extras, 1):
        if coberto is None:
            coberto = _nada_coberto(textura)
        try:
            textura, outro, coberto = _projetar_uma(render, textura, extra, minimo, coberto, lado)
        except Exception as exc:  # noqa: BLE001 - uma extra ruim não pode custar as outras
            outro = f"falha: {exc}"
        aviso += f"; extra {i} ({lado or 'sem lado'}): {outro}"
    return textura, aviso


def _nada_coberto(textura):
    import numpy as np
    return np.zeros((*textura.shape[:2], 2), "float32")


def _projetar_uma(render, textura, foto, minimo, coberto=None, lado_foto=None):
    """Põe a FOTO, na resolução dela, por cima da pintura nos pontos vistos de frente. A pintura sai
    a 512 px por vista: olhos, pele e tecido ficavam borrados e a cor desviava. Devolve a textura,
    um texto do que fez e, por ponto do atlas, quanto a foto cobre e quão de frente ela o vê.
    `coberto` é esse mapa das fotos anteriores: só vem quando esta é uma foto extra.
    Eixos do Hunyuan: câmera da frente em +y, imagem u = -x e v = +z, meia-largura 0,6. A foto nem
    sempre é de frente: _achar_camera gira a malha até a silhueta bater."""
    import cv2
    import numpy as np
    import torch_rasterizer as tr
    torch = get_torch()
    if foto is None or foto.mode != "RGBA":
        return textura, "foto sem recorte: não projetada", coberto
    foto = np.asarray(foto).astype("float32") / 255
    camera = _escolher_camera(foto, textura, render) if coberto is None else _camera_extra(foto, textura, render, lado_foto)
    if camera is None:
        return textura, "ângulo em dúvida: foto não projetada", coberto
    pos, tri, n = _olhar(render.vtx_pos, *camera), render.pos_idx.long(), 2048
    clip = torch.stack([-pos[:, 0] / .6, pos[:, 2] / .6, -pos[:, 1] / 2, torch.ones_like(pos[:, 0])], 1)
    faces, bari = tr.rasterize_image(clip, render.pos_idx, None, n, n)
    malha = (faces > 0).cpu().numpy()
    if not malha.any() or not (foto[..., 3] > .5).any():
        return textura, "silhueta vazia: não projetada", coberto
    prof = tr.interpolate(pos[None, :, 1:2].contiguous(), faces, bari, render.pos_idx)[0, ..., 0].cpu().numpy()
    prof[~malha] = -9
    encaixe, iou = _encaixar_foto(foto[..., 3], malha)
    if iou < minimo:
        return textura, f"silhuetas não batem (IoU {iou:.2f}): foto não projetada", coberto

    # Foto no quadro do render; cor premultiplicada para o fundo não vazar no contorno.
    quadro = np.dstack([foto[..., :3] * foto[..., 3:], foto[..., 3]])
    quadro = cv2.warpAffine(quadro, encaixe, (n, n), flags=cv2.INTER_AREA if encaixe[0, 0] < 1 else cv2.INTER_CUBIC)
    quadro = quadro.clip(0, 1)
    alfa = quadro[..., 3]
    cor = (quadro[..., :3] / np.maximum(alfa, .05)[..., None]).clip(0, 1).astype("float32")
    # O recorte deixa furinhos na transparência, e cada um tirava a foto de um círculo em volta.
    tapado = cv2.morphologyEx(alfa, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    alfa = np.where(alfa > .5, tapado, alfa)

    # Foto grande pede atlas maior; o resto da textura só é ampliado.
    tex = textura.cpu().numpy().astype("float32")
    lado, antes = tex.shape[0], render.texture_size
    if lado == 2048 and max(foto.shape[:2]) >= 1400:
        lado = 4096
        tex = cv2.resize(tex, (lado, lado), interpolation=cv2.INTER_CUBIC).clip(0, 1)
    if coberto is not None and len(coberto) != lado:
        coberto = cv2.resize(coberto, (lado, lado), interpolation=cv2.INTER_LINEAR)
    # O atlas duplica vértices nas costuras: soma as normais por posição, senão quebram ali.
    junta = torch.unique((pos * 1e5).round().long(), dim=0, return_inverse=True)[1]
    canto = pos[tri]
    normal_face = torch.cross(canto[:, 1] - canto[:, 0], canto[:, 2] - canto[:, 0], dim=1)
    normal = torch.zeros_like(pos)
    for i in range(3):
        normal.index_add_(0, junta[tri[:, i]], normal_face)
    normal = torch.nn.functional.normalize(normal, dim=1)[junta]
    if (normal[:, 1] * pos[:, 1]).sum() < 0:
        normal = -normal
    render.texture_size = (lado, lado)
    try:
        tem = render.uv_feature_map(torch.ones_like(pos)).cpu().numpy()[..., 0] > .5
        p = render.uv_feature_map(pos).cpu().numpy()[tem]
        nt = render.uv_feature_map(normal).cpu().numpy()[tem]
    finally:
        render.texture_size = antes
    cosseno = nt[:, 1] / np.maximum(np.linalg.norm(nt, axis=1), 1e-6)
    u, v = (.5 - p[:, 0] / 1.2) * (n - 1), (.5 + p[:, 2] / 1.2) * (n - 1)

    # Peso: some em 72 graus, nos pontos tapados e perto de contornos e degraus de profundidade.
    viz = np.ones((9, 9), "uint8")
    bom = malha & (alfa > .98) & (cv2.dilate(prof, viz) - cv2.erode(prof, viz) <= .035)
    borda = ((cv2.distanceTransform(bom.astype("uint8"), cv2.DIST_L2, 5) - 3) / 8).clip(0, 1).astype("float32")
    visto = p[:, 1] >= prof[v.round().astype(int).clip(0, n - 1), u.round().astype(int).clip(0, n - 1)] - .006
    peso = np.clip((cosseno - .3) / .5, 0, 1)
    peso = peso * peso * (3 - 2 * peso) * visto * _amostrar(borda, u, v)[:, 0]

    # A pintura segue a malha; a foto, nem sempre: leva olhos e boca da foto até os da pintura.
    uv = tr.interpolate(render.vtx_uv[None].contiguous(), faces, bari, render.uv_idx)[0].cpu().numpy() * (lado - 1)
    frente = cv2.remap(tex, uv[..., 0].astype("float32"), uv[..., 1].astype("float32"), cv2.INTER_LINEAR)
    fluxo = _fluxo_foto(frente, cor, malha & (alfa > .5), longe=2 if coberto is None else 1)
    if coberto is not None and abs(camera[0]) > 150:
        fluxo[:] = 0  # nas costas a pintura é inventada: não há traço dela a seguir
    u0, v0 = u, v
    desvio = _amostrar(fluxo, u * 512 / n, v * 512 / n) * (n / 512)
    u, v = u + desvio[:, 0], v + desvio[:, 1]
    peso = peso * np.clip(_amostrar(alfa, u, v)[:, 0] * 10 - 9, 0, 1)

    nova = _amostrar(cor, u, v)
    base = tex[tem]
    if coberto is not None:
        antes, chave = coberto[tem].T
        nova = _mesma_luz(nova, base, np.minimum(peso, antes) > .6)
        ganha = np.clip((peso * cosseno - chave) / .25, 0, 1)
        peso = peso * ganha * ganha * (3 - 2 * ganha)
    if (peso > .5).sum() > 500:
        if coberto is None:
            base = _igualar_cor(base, nova, peso, p, pos.device)
            nova = _sombra_da_beira(base, nova, peso, p)
        tex[tem] = base
        peso = peso * (1 - _amostrar(_foto_de_outra_peca(tex, uv, cor, fluxo, prof, malha), u0, v0)[:, 0])
        onde = np.zeros((lado, lado), "float32")
        onde[tem] = peso
        peso = peso * (1 - _amostrar(_traco_dobrado(tex, onde, uv, cor, fluxo, malha), u0, v0)[:, 0])
    if coberto is not None:
        base = _emendar(base, nova, peso, antes, p)
    tex[tem] = base + peso[:, None] * (nova - base)
    if coberto is None:
        coberto = np.zeros((lado, lado, 2), "float32")
    antes, chave = coberto[tem].T
    coberto[tem] = np.stack([1 - (1 - antes) * (1 - peso), np.maximum(chave, peso * cosseno)], 1)
    # Fora das ilhas do atlas: cor do ponto válido mais próximo, para o mipmap não puxar cor errada.
    from scipy.ndimage import distance_transform_edt
    i, j = distance_transform_edt(~tem, return_distances=False, return_indices=True)
    tex = tex[i, j].clip(0, 1)
    render.texture_size = (lado, lado)  # o set_texture do Hunyuan reduz para este tamanho
    return torch.tensor(tex).float().to(textura.device), f"foto projetada (IoU {iou:.2f}, textura {lado})", coberto


def _sombra_da_beira(base, nova, peso, p, m=512, raio=26, teto=16):
    """A foto termina perto do contorno, onde costuma haver sombra: cortada ali, ela virava mancha (a testa
    do anão). Perto dessa beira a claridade geral vai à da pintura; o detalhe e o miolo ficam os da foto."""
    import cv2
    import numpy as np

    def lab(x):
        return cv2.cvtColor(x.reshape(-1, 1, 3).clip(0, 1).astype("float32"), cv2.COLOR_RGB2LAB)[:, 0]

    sim = np.flatnonzero(peso > .02)
    if len(sim) < 500:
        return nova
    u, v = (.5 - p[sim, 0] / 1.2) * (m - 1), (.5 + p[sim, 2] / 1.2) * (m - 1)
    cor = lab(nova[sim])
    onde = v.round().astype(int).clip(0, m - 1) * m + u.round().astype(int).clip(0, m - 1)
    quantos = np.maximum(np.bincount(onde, minlength=m * m), 1)
    w, dif = ((np.bincount(onde, x, m * m) / quantos).reshape(m, m).astype("float32")
              for x in (peso[sim], cor[:, 0] - lab(base[sim])[:, 0]))
    geral = cv2.GaussianBlur(dif * w, (0, 0), 9) / np.maximum(cv2.GaussianBlur(w, (0, 0), 9), 1e-3)
    # Risco fino sem foto no meio do rosto (lado do nariz, pálpebra) não é beira.
    dentro = cv2.morphologyEx((w > .5).astype("uint8"), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    t = (cv2.distanceTransform(dentro, cv2.DIST_L2, 5) / raio).clip(0, 1)
    cor[:, 0] -= _amostrar(geral.clip(-teto, teto) * (1 - t * t * (3 - 2 * t)), u, v)[:, 0]
    cor[:, 0] = cor[:, 0].clip(0, 100)
    nova = nova.copy()
    nova[sim] = cv2.cvtColor(cor.reshape(-1, 1, 3), cv2.COLOR_LAB2RGB)[:, 0].clip(0, 1)
    return nova


def _mesma_luz(nova, base, ambas):
    """A luz muda de uma foto para a outra: leva a extra à cor da anterior por UM desvio só, a mediana
    dos pontos que as duas veem. Por região, uma foto mal encaixada tingia a seguinte (o urso)."""
    import cv2
    import numpy as np
    if ambas.sum() < 500:
        return nova
    a, b = (cv2.cvtColor(x.reshape(-1, 1, 3).clip(0, 1).astype("float32"), cv2.COLOR_RGB2LAB)[:, 0] for x in (nova, base))
    a = a + np.median((b - a)[ambas], axis=0).clip(-12, 12)
    a[:, 0] = a[:, 0].clip(0, 100)
    return cv2.cvtColor(a.reshape(-1, 1, 3).astype("float32"), cv2.COLOR_LAB2RGB)[:, 0].clip(0, 1)


def _emendar(base, nova, peso, antes, p, alcance=.12):
    """Leva a pintura em volta da foto extra ao tom dela, cada vez menos até `alcance`: sem isso a luz da
    foto terminava numa borda visível. Só valem vizinhos perto E de cor parecida, para o macacão não tingir
    a orelha. Onde a foto anterior já cobre, não mexe."""
    import cv2
    import numpy as np
    from scipy.spatial import cKDTree
    beira = np.flatnonzero((peso > .3) & (antes < .5))
    if len(beira) < 500:
        return base
    beira = np.random.default_rng(0).choice(beira, min(len(beira), 40000), replace=False)
    a, b = (cv2.cvtColor(x.reshape(-1, 1, 3).clip(0, 1).astype("float32"), cv2.COLOR_RGB2LAB)[:, 0] for x in (base, nova[beira]))
    muda = np.flatnonzero((peso < .98) & (antes < .98))
    # Milhões de pontos do atlas, poucas posições e cores: calcula por célula de 0,01. 25 de cor = 0,1.
    x = np.hstack([p, a / 250])
    celula = (x[muda] / .01).round().astype("int64")
    _, um, volta = np.unique((celula + 128) @ (256 ** np.arange(6)), return_index=True, return_inverse=True)
    dist, i = cKDTree(x[beira]).query(celula[um] * .01, k=64, distance_upper_bound=alcance, workers=-1)
    vale = np.isfinite(dist)
    dif = np.vstack([b - a[beira], np.zeros((1, 3), "float32")])[i]
    media = (dif * vale[..., None]).sum(1) / np.maximum(vale.sum(1), 1)[:, None]
    forca = np.clip(1 - np.where(vale[:, 0], dist[:, 0], alcance) / alcance, 0, 1) ** 2
    a[muda] += ((media.clip(-20, 20) * forca[:, None])[volta.reshape(-1)] * (1 - antes[muda, None])).astype("float32")
    a[:, 0] = a[:, 0].clip(0, 100)
    base = base.copy()
    base[muda] = cv2.cvtColor(a[muda].reshape(-1, 1, 3), cv2.COLOR_LAB2RGB)[:, 0].clip(0, 1)
    return base


def _foto_de_outra_peca(tex, uv, cor, fluxo, prof, malha):
    """Onde a foto que cai na malha é da peça vizinha, de 0 a 1. A peça da foto nunca tem o tamanho exato
    da malha, e o que sobra cai na outra (o vaso na parede da casa). Barra só perto de um degrau de
    profundidade e só se a foto discorda da pintura dali e parece a do outro lado do degrau: a pintura
    erra em outros lugares, e lá a foto é que está certa. Brilho pesa menos, para não barrar sombra."""
    import cv2
    import numpy as np
    n, m = len(malha), fluxo.shape[0]
    y, x = np.mgrid[:m, :m].astype("float32")
    dentro = cv2.resize(malha.astype("float32"), (m, m), interpolation=cv2.INTER_AREA) > .99
    fundo = cv2.resize(prof, (m, m), interpolation=cv2.INTER_NEAREST)
    pintura = cv2.remap(tex, uv[..., 0].astype("float32"), uv[..., 1].astype("float32"), cv2.INTER_LINEAR)
    pintura, foto = (cv2.resize(c, (m, m), interpolation=cv2.INTER_AREA) for c in (pintura, cor))
    foto = cv2.remap(foto, x + fluxo[..., 0], y + fluxo[..., 1], cv2.INTER_LINEAR)
    a, b = (cv2.cvtColor(c.clip(0, 1), cv2.COLOR_RGB2LAB) * np.float32([.5, 1, 1]) for c in (foto, pintura))
    daqui, outra = np.linalg.norm(a - b, axis=2), np.full((m, m), 1e3, "float32")
    for dy in range(-8, 9, 2):
        for dx in range(-8, 9, 2):
            if 0 < dx * dx + dy * dy <= 64:
                viz = np.float32([[1, 0, dx], [0, 1, dy]])
                f, p = (cv2.warpAffine(c, viz, (m, m), flags=cv2.INTER_NEAREST, borderValue=-9) for c in (fundo, b))
                vale = dentro & (f > -5) & (np.abs(f - fundo) > .035)
                outra = np.where(vale, np.minimum(outra, np.linalg.norm(a - p, axis=2)), outra)
    fora = ((daqui - 14) / 14).clip(0, 1) * (outra < .6 * daqui)
    fora = cv2.dilate(cv2.medianBlur(fora.astype("float32"), 3), np.ones((3, 3), "uint8"))
    return cv2.resize(cv2.GaussianBlur(fora, (0, 0), 1), (n, n))


def _traco_dobrado(tex, onde, uv, cor, fluxo, malha):
    """Onde a foto repetiria um traço escuro da pintura (narina, olho, vão de grade), de 0 a 1. Se um
    traço da pintura continua à vista porque a foto não o cobre, e a foto traz outro ali perto que a
    pintura não tem, os dois são o mesmo traço em lugares diferentes: fica só o da pintura."""
    import cv2
    import numpy as np
    n, m = len(malha), fluxo.shape[0]
    y, x = np.mgrid[:m, :m].astype("float32")
    dentro = cv2.resize(malha.astype("float32"), (m, m), interpolation=cv2.INTER_AREA) > .99
    ux, uy = uv[..., 0].astype("float32"), uv[..., 1].astype("float32")
    pintura, w = (cv2.resize(cv2.remap(c, ux, uy, cv2.INTER_LINEAR), (m, m), interpolation=cv2.INTER_AREA) for c in (tex, onde))
    foto = cv2.remap(cv2.resize(cor, (m, m), interpolation=cv2.INTER_AREA), x + fluxo[..., 0], y + fluxo[..., 1], cv2.INTER_LINEAR)
    area = cv2.GaussianBlur(dentro.astype("float32"), (0, 0), 12) + 1e-3

    def escuro(c):
        luz = cv2.GaussianBlur(cv2.cvtColor(c.clip(0, 1), cv2.COLOR_RGB2LAB)[..., 0], (0, 0), 1)
        return (cv2.GaussianBlur(luz * dentro, (0, 0), 12) / area - luz) * dentro

    def perto(c, raio):
        return cv2.dilate(c.astype("uint8"), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * raio + 1,) * 2)) > 0

    p, f = escuro(pintura), escuro(foto)
    sobra = (p > 16) & (w < .5) & ~perto((f > 16) & (w > .5), 3)
    novo = (f > 16) & (w > .2) & ~perto(p > 8, 3)
    sobra, novo = (cv2.morphologyEx(c.astype("uint8"), cv2.MORPH_OPEN, np.ones((3, 3), "uint8")) for c in (sobra, novo))
    partes = cv2.connectedComponents(novo)[1]
    toca = np.unique(partes[perto(sobra, 10)])
    # Barrar não pode descobrir um traço da pintura que a foto escondia (a boca do viajante).
    lab = cv2.GaussianBlur(cv2.cvtColor(pintura.clip(0, 1), cv2.COLOR_RGB2LAB), (0, 0), 1)
    media = cv2.GaussianBlur(lab * dentro[..., None], (0, 0), 12) / area[..., None]
    oculto = (np.linalg.norm(lab - media, axis=2) > 14) & (w > .5) & dentro
    fora = np.zeros((m, m), bool)
    for i in toca[toca > 0]:
        parte = perto(partes == i, 5)
        if oculto[parte].mean() < .15:
            fora |= parte
    # Lasca de foto solta entre degraus (as ripas do trem): ali todo escuro novo é mancha.
    largo = cv2.morphologyEx(w, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    lasca = (w > .05) & (largo < .5 * w)
    fora |= perto(lasca & (f > p + 8) & (f > 8), 2) & perto(lasca, 1)
    return cv2.resize(cv2.GaussianBlur(fora.astype("float32"), (0, 0), 1.5), (n, n))


def _olhar(pos, giro, elevacao, distancia):
    """A malha como a câmera a vê: girada (graus) e, com distância, já em perspectiva. Assim o resto
    da projeção continua valendo para uma câmera de frente e sem perspectiva."""
    if not (giro or elevacao or distancia):
        return pos
    torch = get_torch()
    a, b = math.radians(giro), math.radians(elevacao)
    x = pos[:, 0] * math.cos(a) - pos[:, 1] * math.sin(a)
    y = pos[:, 0] * math.sin(a) + pos[:, 1] * math.cos(a)
    y, z = y * math.cos(b) + pos[:, 2] * math.sin(b), pos[:, 2] * math.cos(b) - y * math.sin(b)
    perto = distancia / (distancia - y) if distancia else 1.
    x, z = x * perto, z * perto
    sobra = max(float(torch.maximum(x.abs(), z.abs()).max()) / .58, 1.)  # caber no quadro de 0,6
    return torch.stack([x, y, z], 1) / sobra


def _achar_camera(alfa, render, ganho=.03):
    """[((giro, elevação, distância), IoU)]: de cada lado, onde a silhueta da malha mais bate com a da
    foto, o melhor primeiro; de lado, um bicho a 40 e a -40 graus tem o mesmo contorno. O Hunyuan
    endireita a forma: foto de lado sai de frente, e a foto caía fora do lugar ou era recusada
    (viajante: IoU 0,66 de frente, 0,90 girando 27 graus com perspectiva). Só sai da frente se a
    silhueta ganhar `ganho`: perto disso o giro é ruído. distância 0 = sem perspectiva."""
    import cv2
    import torch_rasterizer as tr
    torch = get_torch()
    f = 256 / max(alfa.shape)
    alfa = cv2.resize(alfa, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    if not (alfa > .5).any():
        return []
    distancias, notas = (0, 4, 2.5, 1.8), {}

    def nota(c):
        if c not in notas:
            p = _olhar(render.vtx_pos, *c)
            clip = torch.stack([-p[:, 0] / .6, p[:, 2] / .6, -p[:, 1] / 2, torch.ones_like(p[:, 0])], 1)
            malha = (tr.rasterize_image(clip, render.pos_idx, None, 256, 256)[0] > 0).cpu().numpy()
            notas[c] = _encaixar_foto(alfa, malha)[1] if malha.any() else 0.
        return notas[c]

    frente = nota((0, 0, 0))
    if frente > 1 - ganho:
        return []
    for g in range(-60, 61, 10):
        for e in (-10, 0, 10, 20):
            for d in (0, 2.5):
                nota((g, e, d))
    achadas = {}
    for lado in (-1, 1):
        for passo in (5, 2.5, 0):
            melhor = max((c for c in notas if c[0] * lado >= 0), key=notas.get)
            g, e, d = melhor
            i = distancias.index(d)
            for outra in distancias[max(i - 1, 0):i + 2] if passo else ():
                for dg in (-passo, 0, passo):
                    for de in (-passo, 0, passo):
                        nota((g + dg, e + de, outra))
        if notas[melhor] >= frente + ganho:
            achadas[melhor] = notas[melhor]
    return sorted(achadas.items(), key=lambda c: -c[1])


def _acordo(foto, textura, render):
    """Função câmera -> correlação (-1 a 1) entre o desenho da pintura e o da foto, vistos dali."""
    import cv2
    import numpy as np
    import torch_rasterizer as tr
    torch, m = get_torch(), 512
    tex = textura.cpu().numpy().astype("float32")
    y, x = np.mgrid[:m, :m].astype("float32")

    def acordo(c):
        p = _olhar(render.vtx_pos, *c)
        clip = torch.stack([-p[:, 0] / .6, p[:, 2] / .6, -p[:, 1] / 2, torch.ones_like(p[:, 0])], 1)
        faces, bari = tr.rasterize_image(clip, render.pos_idx, None, m, m)
        malha = (faces > 0).cpu().numpy()
        uv = tr.interpolate(render.vtx_uv[None].contiguous(), faces, bari, render.uv_idx)[0].cpu().numpy()
        uv = (uv * (np.float32(tex.shape[1::-1]) - 1)).astype("float32")
        pintura = cv2.remap(tex, uv[..., 0], uv[..., 1], cv2.INTER_LINEAR)
        quadro = np.dstack([foto[..., :3] * foto[..., 3:], foto[..., 3]])
        quadro = cv2.warpAffine(quadro, _encaixar_foto(foto[..., 3], malha)[0], (m, m), flags=cv2.INTER_AREA)
        dentro = malha & (quadro[..., 3] > .9)
        cor = quadro[..., :3] / np.maximum(quadro[..., 3:], .05)
        fluxo = _fluxo_foto(pintura, cor, dentro)
        cor = cv2.remap(cor, x + fluxo[..., 0], y + fluxo[..., 1], cv2.INTER_LINEAR)
        miolo = cv2.erode(dentro.astype("uint8"), np.ones((9, 9), "uint8")) > 0
        if miolo.sum() < 500:
            return 0.
        tracos = []
        for c in (pintura, cor):
            cinza = cv2.GaussianBlur(cv2.cvtColor(np.where(dentro[..., None], c, .5).astype("float32"),
                                                  cv2.COLOR_RGB2GRAY), (0, 0), 2)
            tracos.append((cinza - cv2.GaussianBlur(cinza, (0, 0), 24))[miolo])
        a, b = (t - t.mean() for t in tracos)
        if a.std() < .002 or b.std() < .002:
            return .5  # sem desenho para comparar, vale a silhueta
        return float((a * b).mean() / (a.std() * b.std()))

    return acordo


def _camera_extra(foto, textura, render, lado=None, folga=.1):
    """Câmera de uma foto extra, na volta toda, ou None na dúvida. Vale a soma de silhueta e desenho.
    Frente e costas têm quase a mesma silhueta, e os dois lados também: sem `lado`, a melhor câmera
    precisa ganhar com `folga` da melhor de outro lado (mais de 60 graus dali); com `lado`, só não pode
    perder por `folga`. De lado a malha é um palpite (a forma vem da frente) e o desenho tem de
    concordar; as costas têm o contorno da frente e dispensam isso, porque lá a pintura é que inventa."""
    import torch_rasterizer as tr
    import cv2
    torch = get_torch()
    alfa = foto[..., 3]
    f = 256 / max(alfa.shape)
    alfa, notas = cv2.resize(alfa, None, fx=f, fy=f, interpolation=cv2.INTER_AREA), {}
    if not (alfa > .5).any():
        return None

    def longe(a, b):
        return abs((a[0] - b[0] + 180) % 360 - 180)

    def nota(c):
        if c not in notas:
            p = _olhar(render.vtx_pos, *c)
            clip = torch.stack([-p[:, 0] / .6, p[:, 2] / .6, -p[:, 1] / 2, torch.ones_like(p[:, 0])], 1)
            malha = (tr.rasterize_image(clip, render.pos_idx, None, 256, 256)[0] > 0).cpu().numpy()
            notas[c] = _encaixar_foto(alfa, malha)[1] if malha.any() else 0.
        return notas[c]

    for g in range(-180, 180, 15):
        for e in (0, 15):
            nota((g, e, 0))
    sementes = []
    for c in sorted(notas, key=notas.get, reverse=True):
        if len(sementes) < 5 and all(longe(c, s) > 40 for s in sementes):
            sementes.append(c)
    alvo = {"back": 180, "left": -90, "right": 90}.get(lado)
    if alvo is not None:
        sementes.append(max((c for c in notas if longe(c, (alvo,)) <= 30), key=notas.get))
    acordo, achadas = _acordo(foto, textura, render), []
    for c in dict.fromkeys(sementes):
        a = acordo(c)
        achadas.append((a + notas[c], c))
    certas = achadas if alvo is None else [a for a in achadas if longe(a[1], (alvo,)) <= 45]
    soma, camera = max(certas)
    rival = max((a[0] for a in achadas if longe(a[1], camera) > 60), default=0)
    if soma - rival < (folga if alvo is None else -folga):
        return None
    for passo in (7.5, 3.75):
        camera = max(((camera[0] + g, camera[1] + e, d) for g in (-passo, 0, passo) for e in (-passo, 0, passo)
                      for d in {camera[2], 0, 2.5}), key=nota)
    # Quem fotografa as costas fica bem atrás, e a malha não é exata: com a foto reta, a silhueta
    # preferia até 11 graus de giro por 0,044 (dragão). Abaixo de 0,05 vale o ângulo redondo.
    redonda = (round(camera[0] / 90) * 90, 0, 0)
    if longe(redonda, camera) <= 15 and nota(redonda) >= notas[camera] - .05:
        camera = redonda
    return camera if longe(camera, (180,)) <= 30 or acordo(camera) >= .6 else None


def _camera_da_silhueta(foto, render, acordo):
    """Entre as câmeras de _achar_camera, a que faz o desenho da pintura concordar com a foto; se
    nenhuma faz, de frente. A silhueta sozinha engana: girava 22 graus uma vaca que estava de frente
    (acordo 0,25 contra 0,77) e um tigre para o lado contrário (-0,01 contra 0,83; ganhou um segundo
    rosto no pescoço). Em 36 fotos, o ângulo errado chegou a 0,24 e o certo ficou de 0,57 para cima,
    menos uma galinha (0,40): nota baixa só vale se também ganha com folga do acordo de frente. None = nenhum
    ângulo convence, nem o de frente: melhor sem foto do que com traço duplicado."""
    achadas = [(acordo(c), iou, c) for c, iou in _achar_camera(foto[..., 3], render)]
    frente = acordo((0, 0, 0))
    if achadas:
        nota, _, camera = max(achadas, key=lambda a: a[0] + a[1])
        if nota + .05 >= frente and (nota >= .4 or nota >= .32 and nota - frente >= .2):
            return camera
    if frente >= .4:
        return 0, 0, 0
    # De frente o desenho também não concorda: um busto tem quase a mesma silhueta girado, e a foto de
    # lado caía de frente (a águia ficou com dois bicos). Um giro pequeno que o desenho confirme ainda
    # serve (a policial, 15 graus); num grande, sem a silhueta a favor, o bico continuava torto: None.
    notas = {(g, 0, 0): acordo((g, 0, 0)) for g in (-15, 0, 15)}
    g = max(notas, key=notas.get)[0]
    notas.update({c: acordo(c) for c in ((g + dg, e, 0) for dg in (-7.5, 0, 7.5) for e in (-7.5, 0, 7.5)) if c not in notas})
    camera = max(notas, key=notas.get)
    return camera if notas[camera] >= .5 and notas[camera] - frente >= .2 else None


def _escolher_camera(foto, textura, render):
    """A câmera da silhueta, acertada pelo desenho. O contorno de um busto quase não muda em 10 graus:
    o de um nobre dava 30 (IoU 0,96, acordo 0,61) com o rosto a 20 (0,82), e ele saía com dois narizes.
    Vale a soma dos dois, e só sai do lugar se ela ganha 0,08."""
    import torch_rasterizer as tr
    torch, acordos, somas, acordo = get_torch(), {}, {}, _acordo(foto, textura, render)

    def nota(c):
        if c not in acordos:
            acordos[c] = acordo(c)
        return acordos[c]

    def soma(c):
        if c not in somas:
            p = _olhar(render.vtx_pos, *c)
            clip = torch.stack([-p[:, 0] / .6, p[:, 2] / .6, -p[:, 1] / 2, torch.ones_like(p[:, 0])], 1)
            malha = (tr.rasterize_image(clip, render.pos_idx, None, 256, 256)[0] > 0).cpu().numpy()
            somas[c] = nota(c) + _encaixar_foto(foto[..., 3], malha)[1]
        return somas[c]

    inicio = melhor = _camera_da_silhueta(foto, render, nota)
    if inicio is None:
        return None
    for passo in (10, 5, 2.5):
        g, e, d = melhor
        melhor = max((melhor, (g - passo, e, d), (g + passo, e, d), (g, e - passo, d), (g, e + passo, d), (g, e, 0)), key=soma)
    return melhor if soma(melhor) - soma(inicio) >= .08 else inicio


def _encaixar_foto(alfa, malha):
    """Escala e deslocamento (foto -> quadro do render) que mais sobrepõem as silhuetas, e o IoU."""
    import cv2
    import numpy as np
    n, m = malha.shape[0], 256
    ys, xs = np.nonzero(alfa > .5)
    my, mx = np.nonzero(malha)
    cx, cy = (xs.min() + xs.max() + 1) / 2, (ys.min() + ys.max() + 1) / 2
    alvo = cv2.resize(malha.astype("float32"), (m, m), interpolation=cv2.INTER_AREA) > .5
    f = max(1, min(alfa.shape) // m)
    peq = cv2.resize(alfa.astype("float32"), None, fx=1 / f, fy=1 / f, interpolation=cv2.INTER_AREA)

    def matriz(q, k=1.):
        return np.float32([[q[0] * k, 0, (q[1] - q[0] * cx) * k], [0, q[0] * k, (q[2] - q[0] * cy) * k]])

    def iou(q):
        a = matriz(q, m / n)
        a[:, :2] *= f
        r = cv2.warpAffine(peq, a, (m, m), flags=cv2.INTER_LINEAR) > .5
        return (r & alvo).sum() / max((r | alvo).sum(), 1)

    q = [(my.max() - my.min() + 1) / (ys.max() - ys.min() + 1), (mx.min() + mx.max() + 1) / 2, (my.min() + my.max() + 1) / 2]
    melhor = iou(q)
    for passo in (.02, .01, .005, .0025, .00125):
        mudou = True
        while mudou:
            mudou = False
            for eixo, d in ((0, q[0]), (1, n / 2), (2, n / 2)):
                for sinal in (1, -1):
                    t = list(q)
                    t[eixo] += sinal * passo * d
                    x = iou(t)
                    if x > melhor + 1e-5:
                        melhor, q, mudou = x, t, True
    return matriz(q), float(melhor)


def _amostrar(imagem, u, v):
    """Bilinear em pontos soltos. O remap do OpenCV só aceita lados < 32767: vai em linhas de 4096."""
    import cv2
    import numpy as np
    sobra = -len(u) % 4096
    m = [np.pad(x.astype("float32"), (0, sobra)).reshape(-1, 4096) for x in (u, v)]
    return cv2.remap(imagem, m[0], m[1], cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).reshape(len(u) + sobra, -1)[:len(u)]


def _fluxo_foto(pintura, foto, dentro, m=512, longe=1):
    """Deslocamento suave (em pixels de m x m) da pintura para a foto. Só vale onde ida e volta
    concordam; o borrão largo impede que o fluxo entorte linhas (a boca do personagem azul).
    `longe` 2 alcança um focinho fora do lugar: o nariz da hiena estava a 4% e saía dobrado. Para escolher
    a câmera, não: um ângulo errado também passava a combinar."""
    import cv2
    import numpy as np

    def cinza(c):
        g = cv2.resize(np.where(dentro[..., None], c, .5).astype("float32"), (m, m), interpolation=cv2.INTER_AREA)
        g = cv2.cvtColor(g, cv2.COLOR_RGB2GRAY) * 255
        media = cv2.GaussianBlur(g, (0, 0), 12)
        contraste = np.sqrt(cv2.GaussianBlur((g - media) ** 2, (0, 0), 12))
        return (128 + 50 * (g - media) / (contraste + 6)).clip(0, 255).astype("uint8")

    a, b = cinza(pintura), cinza(foto)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    ida, volta = dis.calc(a, b, None), dis.calc(b, a, None)
    y, x = np.mgrid[:m, :m].astype("float32")
    erro = np.linalg.norm(ida + cv2.remap(volta, x + ida[..., 0], y + ida[..., 1], cv2.INTER_LINEAR), axis=2)
    mm = cv2.resize(dentro.astype("float32"), (m, m), interpolation=cv2.INTER_AREA) > .5
    fe = (mm & (erro < 1.5) & (np.linalg.norm(ida, axis=2) < m * .03 * longe)).astype("float32")

    def borrar(sigma):
        area = cv2.GaussianBlur(fe, (0, 0), sigma) + .05
        return np.dstack([cv2.GaussianBlur(ida[..., i] * fe, (0, 0), sigma) / area for i in (0, 1)])

    # Par falso em parede lisa destoa da vizinhança e entortava a foto ali (a coluna da casa).
    fe *= np.linalg.norm(ida - borrar(48), axis=2) < 4 * (3 if longe > 1 else 1)
    return borrar(16).astype("float32")


def _igualar_cor(base, nova, peso, pos, device, k=64):
    """Leva a cor do resto da textura (lados, costas) para a da foto, em Lab. Agrupa por cor e
    posição, e cada grupo herda o acerto dos grupos de cor parecida mais próximos: um acerto só
    por cor clareava o filtro preto por causa dos óculos."""
    import cv2
    import numpy as np
    torch = get_torch()

    def lab(x):
        return cv2.cvtColor(x.reshape(-1, 1, 3).clip(0, 1).astype("float32"), cv2.COLOR_RGB2LAB)[:, 0]

    lb = lab(base)
    x = np.hstack([lb / 9, pos / .08]).astype("float32")
    cv2.setRNGSeed(0)
    amostra = np.random.default_rng(0).choice(len(x), min(len(x), 40000), replace=False)
    centros = cv2.kmeans(x[amostra], k, None, (3, 20, .1), 1, cv2.KMEANS_PP_CENTERS)[2]
    x, dif, w, c = (torch.tensor(a, dtype=torch.float32, device=device)
                    for a in (x, lab(nova) - lb, np.where(peso > .5, peso, 0), centros))
    largura = 2 * (.7 * torch.cdist(c, c).topk(2, largest=False).values[:, 1].median()) ** 2
    lotes = [slice(i, i + (1 << 19)) for i in range(0, len(x), 1 << 19)]

    def grupo(s):
        return torch.softmax(-torch.cdist(x[s], c) ** 2 / largura, 1)

    massa, soma = torch.zeros(k, device=device), torch.zeros(k, 3, device=device)
    for s in lotes:
        g = grupo(s) * w[s, None]
        massa += g.sum(0)
        soma += g.T @ dif[s]
    perto = torch.exp(-torch.cdist(c[:, :3], c[:, :3]) ** 2 / 2 - torch.cdist(c[:, 3:], c[:, 3:]) ** 2 / 8)
    perto = perto * (massa / (massa + 300))
    acerto = (perto @ (soma / (massa[:, None] + 1e-6)) / (perto.sum(1, keepdim=True) + .05)).clamp(-40, 40)
    lb = lb + torch.cat([grupo(s) @ acerto for s in lotes]).cpu().numpy()
    lb[:, 0] = lb[:, 0].clip(0, 100)
    return cv2.cvtColor(lb.reshape(-1, 1, 3).astype("float32"), cv2.COLOR_LAB2RGB)[:, 0].clip(0, 1)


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
        texgen = sys.modules.get("hy3dgen.texgen.pipelines")
        if hasattr(texgen, "Multiview_Diffusion_Net"):
            _um_modelo_por_vez(texgen)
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


def _fotos_extras(fotos, lados):
    """[(foto recortada, lado)] das fotos além da frontal. `lados` (params["imageSides"]) acompanha
    imagePaths, um por foto: "front", "back", "left" ou "right". Sem ele nada muda na pintura."""
    from PIL import Image
    extras, gama = [], None
    for foto, lado in list(zip(fotos, lados or []))[1:]:
        if lado not in ("back", "left", "right"):
            continue
        gama = gama or _gama_da_foto(fotos[0])
        try:
            extras.append((_clarear(_recortar(Image.open(foto)), gama), lado))
        except Exception as exc:  # noqa: BLE001 - sem a extra ainda há modelo
            print(f"[cor] foto extra ({lado}) ignorada: {exc}", flush=True)
    return extras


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
        return _paint_child(mesh, image, progress, tmp, trimesh, subprocess, params.get("fotosExtras"))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _sem_metal(mesh):
    """No glTF, material sem `metallicFactor` é 100% metal: a pele pintada aparecia como bronze em
    qualquer programa. Só completa o que falta; valor ou mapa de metal já definidos ficam."""
    mat = getattr(getattr(mesh, "visual", None), "material", None)
    if mat is None:
        return mesh
    if hasattr(mat, "to_pbr"):
        mat = mat.to_pbr()
    if mat.metallicFactor is None and mat.metallicRoughnessTexture is None:
        mat.metallicFactor = 0.0
    mesh.visual.material = mat
    return mesh


def _paint_child(mesh, image, progress, tmp, trimesh, subprocess, extras=None):
    ref = tmp / "ref.png"
    if isinstance(image, (str, os.PathLike)):
        ref = Path(image)
    else:
        image.save(ref)
    mesh.export(tmp / "in.glb")
    if progress:
        progress(78, "pintando com as cores da imagem")
    env = dict(os.environ, GERADOR3D_WORKER=str(Path(__file__).resolve().parent))
    env.pop("GERADOR3D_EXTRAS", None)
    for i, (extra, lado) in enumerate(extras or []):
        extra.save(tmp / f"extra{i}-{lado}.png")
        env["GERADOR3D_EXTRAS"] = str(tmp)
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
        # com as bibliotecas de cor.
        import fast_simplification
        import trimesh
        # Solda antes: modelo carregado com textura traz os pontos das costuras repetidos, e a redução
        # abria a malha ali (as duas do PC do dono, fechadas, saíam com 18 mil e 7 mil arestas soltas).
        mesh = trimesh.Trimesh(mesh.vertices, mesh.faces)
        # agg=3: o padrão (7) tem pressa e enruga pálpebras e lábios. Em 107 formas o erro das normais
        # cai de 3,5 para 2,0 graus com as mesmas faces e o mesmo tempo; abaixo de 3 a meta não é atingida.
        verts, tris = fast_simplification.simplify(mesh.vertices, mesh.faces, target_count=faces, agg=3)
        mesh = trimesh.Trimesh(*_sem_dobras(verts, tris))
    pipe.fotos_extras = params.get("fotosExtras") or ()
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
    pasta = os.environ.get("GERADOR3D_EXTRAS")  # posto por _paint_child, no processo da cor
    achadas = sorted(Path(pasta).glob("extra*-*.png")) if pasta else ()
    from PIL import Image
    params = {**params, "fotosExtras": [(Image.open(p).convert("RGBA"), p.stem.split("-")[1]) for p in achadas]}
    mesh = _paint_isolated(mesh, image_path, params, progress, "paint")
    if progress:
        progress(90, "exportando GLB")
    _sem_metal(mesh).export(out_path)


_BACKENDS = {
    "triposr": _triposr,
    "trellis": _trellis,
    "hunyuan": _hunyuan,
    "hunyuan-mini": _hunyuan_mini,
    "hunyuan-mini-mv": _hunyuan_mini_mv,
}


def generate(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    """Dispatcher: roda o backend escolhido para produzir out_path (.glb). Devolve um aviso para o usuário, ou None."""
    fn = _BACKENDS.get((backend_name or "triposr").lower())
    if fn is None:
        raise ValueError(
            f"Backend '{backend_name}' desconhecido. "
            f"Opções: {', '.join(_BACKENDS)}."
        )
    return fn(task, prompt, image_path, out_path, progress, params or {})
