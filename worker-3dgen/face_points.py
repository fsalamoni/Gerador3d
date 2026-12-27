"""Onde ficam os olhos e a boca de uma criatura (réptil, felino, ave…), em vistas dela.

O detector do navegador só conhece gente. Aqui se usa a rede de visão que já vem dentro do gerador de forma
(DINOv2, no arquivo do Hunyuan3D-2mini): ela dá a "mesma parte" de dois bichos quase o mesmo número. As
referências são as criaturas de fábrica, desenhadas pelo próprio navegador com os pontos conhecidos.
Medido com 9 bichos, cada um fora das referências: metade dos pontos a menos de 0,06 da distância entre os olhos.
"""
import base64
import glob
import io
import os
import threading
from pathlib import Path

LAYERS = 23   # a camada do meio foi a melhor das cinco medidas; as de cima trocam um olho pelo outro
SIDE = 518
GRID = SIDE // 14
NAMES = ["eyeLeft", "eyeRight", "mouthLeft", "mouthRight", "upperLip", "lowerLip"]
PREFIX = "conditioner.main_image_encoder.model."
KEEP = 20    # segundos com a rede na placa depois do último pedido: um personagem faz uns quatro, e carregar leva mais que responder
# Cabeça de ave ou não: um peso por número da rede (de -127 a 127), sobre a média da figura. Aprendido em 10 aves e 10
# outros bichos desenhados neste PC; `BIRD_AT` soma no fim, e a página toma por ave o que passa de 0,6.
BIRD_BY, BIRD_AT = 0.0061273, 0.1976
BIRD = (
    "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"
    "A+vhA/T8AwoK+P/j+wrTLBb//vsX9fol"
)
_lock = threading.Lock()
_net = None
_timer = None


def weights():
    """Arquivo do Hunyuan3D-2mini no cache, ou None se a geração ainda não foi usada neste PC."""
    from huggingface_hub.constants import HUGGINGFACE_HUB_CACHE as HF_HUB_CACHE  # nome que existe nas versões antigas e novas
    found = glob.glob(os.path.join(HF_HUB_CACHE, "models--tencent--Hunyuan3D-2mini", "snapshots", "*",
                                   "hunyuan3d-dit-v2-mini", "model.fp16.safetensors"))
    return found[0] if found else None


def _network(path):
    import torch
    from safetensors import safe_open
    from transformers import Dinov2Config, Dinov2Model
    config = Dinov2Config(hidden_size=1536, num_hidden_layers=LAYERS, num_attention_heads=24, mlp_ratio=4,
                          image_size=SIDE, patch_size=14, use_swiglu_ffn=True)
    with torch.device("meta"):
        net = Dinov2Model(config)
    state = {}
    with safe_open(path, "pt", device="cpu") as f:
        for key in f.keys():
            name = key[len(PREFIX):]
            part = name.split(".")
            if key.startswith(PREFIX) and not (part[0] == "encoder" and int(part[2]) >= LAYERS):
                state[name] = f.get_tensor(key)
    net.load_state_dict(state, strict=True, assign=True)
    return net.eval().to("cuda", torch.float16)


def _loaded(path):
    """A rede, carregada só se não estiver na placa. Com `_lock` na mão."""
    global _net, _timer
    if _timer:
        _timer.cancel()
        _timer = None
    if _net is None:
        _net = _network(path)
    return _net


def _drop():
    global _net
    if _net is not None:
        import torch
        _net = None
        torch.cuda.empty_cache()


def release():
    """Devolve a memória da placa. Chamado sozinho depois de `KEEP` segundos parado e antes de gerar."""
    with _lock:
        _drop()


def _tokens(net, images):
    """[n, GRID, GRID, 1536], cada um com tamanho 1."""
    import numpy as np
    import torch
    from PIL import Image
    p = next(net.parameters())
    mean, std = (torch.tensor(v).view(3, 1, 1) for v in ([0.485, 0.456, 0.406], [0.229, 0.224, 0.225]))
    out = []
    for k in range(0, len(images), 4):
        batch = []
        for data in images[k:k + 4]:
            img = Image.open(io.BytesIO(base64.b64decode(data.split(",", 1)[-1]))).convert("RGB").resize((SIDE, SIDE))
            batch.append((torch.from_numpy(np.array(img)).permute(2, 0, 1) / 255 - mean) / std)
        h = net(torch.stack(batch).to(p.device, p.dtype), output_hidden_states=True).hidden_states[LAYERS][:, 1:]
        out.append(torch.nn.functional.normalize(h.float(), dim=-1).view(len(batch), GRID, GRID, -1))
    return torch.cat(out)


def _figure(data):
    """[GRID * GRID] de 0 e 1: onde há figura. O fundo das fotos do app é liso, da cor do canto."""
    import numpy as np
    from PIL import Image
    x = np.asarray(Image.open(io.BytesIO(base64.b64decode(data.split(",", 1)[-1]))).convert("RGB").resize((SIDE, SIDE))).astype(int)
    return ((abs(x - x[4, 4]).max(2) > 25).reshape(GRID, 14, GRID, 14).mean((1, 3)) > .6).ravel()


def _bird(grids, images):
    """Por imagem, quanto a figura parece cabeça de ave: perto de 1 é, perto de 0 não é."""
    import numpy as np
    w = np.frombuffer(base64.b64decode("".join(BIRD)), "int8").astype("float32") * BIRD_BY
    each = grids.reshape(len(images), GRID * GRID, -1) @ w
    seen = [_figure(data) for data in images]
    return [round(float(s[f].mean()) + BIRD_AT, 4) if f.any() else 0.0 for s, f in zip(each, seen)]


def find(images, refs, cache: Path):
    """Picos de semelhança: por imagem e por giro da referência, {ponto: [x, y, semelhança]} em 0..1.
    Em `bird`, quanto a cabeça parece de ave.

    `refs` = [{image, yaw, points: {nome: [x, y]}}], só na primeira vez; depois valem as guardadas em `cache`.
    """
    import numpy as np
    import torch
    import torch.nn.functional as F
    global _timer
    path = weights()
    if not path:
        raise RuntimeError("sem os pesos do Hunyuan3D-2mini")
    with _lock, torch.inference_mode():
        # No processador seriam minutos com o Estúdio parado: sem placa livre (geração em curso), o usuário marca os pontos.
        if _net is None and (not torch.cuda.is_available() or torch.cuda.mem_get_info()[0] < 4e9):
            raise RuntimeError("placa de vídeo ocupada ou ausente")
        try:
            net = _loaded(path)
            if refs:
                grid = _tokens(net, [r["image"] for r in refs]).permute(0, 3, 1, 2)
                vec, name, yaw = [], [], []
                for i, r in enumerate(refs):
                    for n, (x, y) in r["points"].items():
                        at = torch.tensor([[[[2 * x - 1, 2 * y - 1]]]], dtype=grid.dtype, device=grid.device)
                        vec.append(F.normalize(F.grid_sample(grid[i:i + 1], at, align_corners=False)[0, :, 0, 0], dim=0))
                        name.append(NAMES.index(n))
                        yaw.append(r["yaw"])
                np.savez(cache, vec=torch.stack(vec).cpu().numpy().astype("float16"), name=name, yaw=yaw)
            known = np.load(cache)
            vec, name, yaw = torch.from_numpy(known["vec"]).float().cuda(), known["name"], known["yaw"]
            grids = _tokens(net, images)
            birds = _bird(grids.cpu().numpy(), images)
            sims = grids.reshape(-1, grids.shape[-1]) @ vec.T
            sims = sims.view(len(images), GRID, GRID, -1)
        except BaseException:
            net = None  # senão esta referência segura a memória
            _drop()
            raise
        _timer = threading.Timer(KEEP, release)
        _timer.daemon = True
        _timer.start()
    out = [{"bird": b} for b in birds]
    size = GRID * 4
    for turn in sorted(set(yaw.tolist())):
        for k, n in enumerate(NAMES):
            use = np.flatnonzero((name == k) & (abs(yaw - turn) <= 30))
            if not len(use):
                continue
            s = sims[..., torch.from_numpy(use).to(sims.device)].topk(min(4, len(use)), -1).values.mean(-1)
            s = F.interpolate(s[:, None], scale_factor=4, mode="bicubic")[:, 0].flatten(1)
            top, at = s.max(1)
            for i in range(len(images)):
                j = int(at[i])
                out[i].setdefault(str(int(turn)), {})[n] = [(j % size + 0.5) / size, (j // size + 0.5) / size, round(float(top[i]), 4)]
    return out
