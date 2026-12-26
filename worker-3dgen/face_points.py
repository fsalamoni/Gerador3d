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


def find(images, refs, cache: Path):
    """Picos de semelhança: por imagem e por giro da referência, {ponto: [x, y, semelhança]} em 0..1.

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
            sims = grids.reshape(-1, grids.shape[-1]) @ vec.T
            sims = sims.view(len(images), GRID, GRID, -1)
        except BaseException:
            net = None  # senão esta referência segura a memória
            _drop()
            raise
        _timer = threading.Timer(KEEP, release)
        _timer.daemon = True
        _timer.start()
    out = [{} for _ in images]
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
