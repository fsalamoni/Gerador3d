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
HEADS = Path(__file__).with_name("face_heads.npz")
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
# Outras marcas, do mesmo jeito que `BIRD`: a espécie, herbívoro (dente chato) e quem usa óculos. Aprendido em figuras feitas
# neste PC, fotos e 3D; a página toma por certo o que passa de 0,5. {nome: (pesos, multiplicador, soma)}.
TRAITS = {
    "feline": ((
        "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"
        "2xv4+fPV+QcBw/01DP39/uIa7cTFFMf5"
    ), 0.0106116, 0.150718),
    "reptile": ((
        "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"
        "Dv0AAxMZ6OP79g0V6/0Q8BX8JRvv6w4H"
    ), 0.00865657, 0.424819),
    "canine": ((
        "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"
        "JfH7HvML9doNFODoIwVQ/jT+984mv0bP"
    ), 0.00856311, -0.0345786),
    "grazer": ((
        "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"
        "6hoZE/A6BwL+/PUN5xAG8hfr7BABNPQR"
    ), 0.00997178, 0.180495),
    "glasses": ((
        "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"
        "DBH2CwzlGEMg9cnvEfHZIuT//PXxKs4I"
    ), 0.0261854, -0.0488104),
}

# A espécie de novo, agora ensinada também com figuras de desenho (`TRAITS` é de bicho realista, e dragão de desenho ficava Humano).
# Só acrescenta: vale quando passa a de `TRAITS` com 0,35 de folga, já descontada na soma. Com menos, robô, elefante e bichinho azul viravam réptil.
TOON = {
    "feline": ((
        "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"
        "1ioA9fbt4+gRngY8/rMRINcX/ijWDdTM"
    ), 0.0147454, -0.323841),
    "reptile": ((
        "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"
        "FxYCFOgf/Pqy7wPgBiMT+xv3+x3V0DnU"
    ), 0.0128079, 0.0425309),
    "canine": ((
        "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"
        "9QXhAvfZBwz38wn6HBoL6kT2F9MN1UfK"
    ), 0.019236, -0.650182),
}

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


def _heads():
    """As cabeças ensinadas: (vetores, nomes, giros). O arquivo guarda a média e 40 direções em 4 bits, para caber em 40 KB."""
    import numpy as np
    d = np.load(HEADS)
    base = np.stack([d["base"] >> 4, d["base"] & 15], -1).reshape(len(d["base"]), -1) - 8.0
    return (d["mean"] + d["coef"] @ base).astype("float32"), d["name"], d["yaw"]


def _looks(grids, images):
    """Por imagem, quanto a figura parece cada coisa (`bird` e as de `TRAITS`): perto de 1 é, perto de 0 não é."""
    import numpy as np
    known = [("bird", (BIRD, BIRD_BY, BIRD_AT)), *TRAITS.items(), *TOON.items()]
    ways = np.stack([np.frombuffer(base64.b64decode("".join(w)), "int8").astype("float32") * by for _, (w, by, _) in known], 1)
    each = grids.reshape(len(images), GRID * GRID, -1) @ ways
    out = []
    for s, f in zip(each, map(_figure, images)):
        mean = s[f].mean(0) if f.any() else None
        look = {}
        for k, (n, (_, _, at)) in enumerate(known):
            look[n] = 0.0 if mean is None else max(look.get(n, -9.0), round(float(mean[k]) + at, 4))
        out.append(look)
    return out


def find(images, refs, cache: Path):
    """Picos de semelhança: por imagem e por giro da referência, {ponto: [x, y, semelhança]} em 0..1.
    Em `bird`, quanto a cabeça parece de ave; em `traits`, de cada espécie, de herbívoro e de quem usa óculos.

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
            # Além das quatro cabeças do app, a média de 19 bichos gerados aqui (gato, tigre, lobo, raposa, touro, cavalo, urso, lagarto…):
            # só com as quatro, a boca do gato caía no nariz e o cavalo não era achado.
            more, names, yaws = _heads()
            vec = torch.from_numpy(np.concatenate([known["vec"].astype("float32"), more])).cuda()
            vec = F.normalize(vec, dim=1)
            name, yaw = np.concatenate([known["name"], names]), np.concatenate([known["yaw"], yaws])
            grids = _tokens(net, images)
            looks = _looks(grids.cpu().numpy(), images)
            sims = grids.reshape(-1, grids.shape[-1]) @ vec.T
            sims = sims.view(len(images), GRID, GRID, -1)
        except BaseException:
            net = None  # senão esta referência segura a memória
            _drop()
            raise
        _timer = threading.Timer(KEEP, release)
        _timer.daemon = True
        _timer.start()
    out = [{"bird": s.pop("bird"), "traits": s} for s in looks]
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
