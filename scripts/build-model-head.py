"""Gera frontend/public/models/rosto-modelo.glb: a cabeça humana do ICT-FaceKit (USC, licença MIT)
inteira, com as 51 expressões ARKit de fábrica em todas as partes (pele, cavidade da boca,
gengiva, língua, dentes, globos oculares). É o "rosto modelo" do app: não passa pelo rig,
já vem com os morphs nomeados como o driver ao vivo espera.

O ICT-FaceKit não traz textura de pele: as cores aqui são por vértice, pintadas por este script
(tom de pele, lábios, sobrancelhas, íris e pupila). É o que mais separa o resultado de uma foto.

Uso: python scripts/build-model-head.py <pasta FaceXModel do ICT-FaceKit>   (requer numpy e Pillow)
Fonte: https://github.com/USC-ICT/ICT-FaceKit/tree/master/FaceXModel
"""
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SRC = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/public/models/rosto-modelo.glb"
IDX = json.loads((SRC / "vertex_indices.json").read_text())
CM = 0.01  # o ICT está em centímetros


def verts(name):
    return np.array([l.split()[1:4] for l in open(SRC / f"{name}.obj") if l.startswith("v ")], float)


N = verts("generic_neutral_mesh")
faces = [
    [int(x.split("/")[0]) - 1 for x in l.split()[1:]]
    for l in open(SRC / "generic_neutral_mesh.obj") if l.startswith("f ")
]


faces_t = [
    [int(x.split("/")[1]) - 1 for x in l.split()[1:]]
    for l in open(SRC / "generic_neutral_mesh.obj") if l.startswith("f ")
]
VT = np.array([l.split()[1:3] for l in open(SRC / "generic_neutral_mesh.obj") if l.startswith("vt ")], float)


def tris(a, b, of=faces):
    return np.array([[f[0], f[i], f[i + 1]] for f in of[a:b] for i in range(1, len(f) - 1)])


def our_name(n):
    """O projeto espelha o usuário: 'Left' é o lado −x; no ICT, _L é o +x."""
    swap = {"jawLeft": "jawRight", "jawRight": "jawLeft", "mouthLeft": "mouthRight", "mouthRight": "mouthLeft"}
    if n[:-2] in ("browInnerUp", "cheekPuff"):
        return n[:-2]
    return n[:-2] + ("Right" if n[-1] == "L" else "Left") if n[-2] == "_" else swap.get(n, n)


shapes = {}
for e in IDX["expressions"]:
    shapes[our_name(e)] = shapes.get(our_name(e), 0) + (verts(e) - N)
assert len(shapes) == 51
NAMES = sorted(shapes)

# ── Formato do rosto: controles com nome, como morphs "id0"… ──
# Os 100 modos de identidade do ICT são componentes estatísticas misturadas (um modo mexe em crânio,
# pescoço e queixo ao mesmo tempo). Cada controle aqui é a combinação dos 100 que muda UMA medida do
# rosto e segura as outras (mínimos quadrados com amortecimento: soltar um pouco as outras rende mais efeito).
# O driver ao vivo só toca nos nomes ARKit, então estes morphs ficam onde a receita os puser.
# A ordem é a mesma de SHAPE_LABELS em frontend/src/components/ModelHeadPanel.tsx.
MODES = np.stack([verts(f"identity{i:03d}") - N for i in range(100)])
LMK = IDX["idx_to_landmark_verts"]  # 68 pontos, ordem iBUG
NECK = np.flatnonzero(N[:11248, 1] < -14)


def measures(V):
    L, skin = V[LMK], V[:11248]
    eye_y = L[[37, 38, 43, 44], 1].mean()
    return np.array([
        np.linalg.norm(skin - skin.mean(axis=0), axis=1).mean(),      # Cabeça (tamanho)
        abs(L[15, 0] - L[1, 0]),                                       # Rosto (largura)
        L[[19, 24], 1].mean() - L[8, 1],                               # Rosto (comprimento)
        abs(L[12, 0] - L[4, 0]),                                       # Mandíbula (largura)
        L[57, 1] - L[8, 1],                                            # Queixo (comprimento)
        L[8, 2] - L[[39, 42], 2].mean(),                               # Queixo (para a frente)
        L[30, 2] - L[[39, 42], 2].mean(),                              # Nariz (projeção)
        abs(L[35, 0] - L[31, 0]),                                      # Nariz (largura)
        L[27, 1] - L[33, 1],                                           # Nariz (comprimento)
        abs(L[54, 0] - L[48, 0]),                                      # Boca (largura)
        L[51, 1] - L[57, 1],                                           # Lábios (grossura)
        abs(L[42, 0] - L[39, 0]),                                      # Olhos (distância)
        (abs(L[45, 0] - L[42, 0]) + abs(L[39, 0] - L[36, 0])) / 2,     # Olhos (tamanho)
        L[[19, 24], 1].mean() - eye_y,                                 # Sobrancelhas (altura)
        skin[:, 1].max() - L[[19, 24], 1].mean(),                      # Testa (altura)
        np.ptp(V[NECK, 0]),                                            # Pescoço (largura)
    ])


G = np.stack([measures(N + m) - measures(N) for m in MODES], axis=1)  # medida × modo, cm por desvio
IDENT = len(G)
spread = np.linalg.norm(G, axis=1)  # desvio-padrão de cada medida na população do ICT
MIX = G.T @ np.linalg.inv(G @ G.T + 0.3 * np.mean(spread ** 2) * np.eye(IDENT)) * spread
# Uma unidade do controle = um desvio-padrão no espaço de rostos do ICT: isolar uma medida das outras
# pode pedir pesos enormes (rosto comprido sem mexer em mais nada), e o rosto sai do plausível.
MIX /= np.linalg.norm(MIX, axis=0)
for i in range(IDENT):
    shapes[f"id{i}"] = np.tensordot(MIX[:, i], MODES, 1)
NAMES += [f"id{i}" for i in range(IDENT)]
got = np.stack([measures(N + shapes[f"id{i}"]) - measures(N) for i in range(IDENT)]) / spread
print("controles: efeito na própria medida, em desvios dela", np.diag(got).round(2), "maior vazamento", np.abs(got - np.diag(np.diag(got))).max().round(2))

# ── Normais, soldando por posição (as partes repetem os vértices na emenda) ──
T_ALL = tris(0, len(faces))
_, weld = np.unique(np.round(N, 4), axis=0, return_inverse=True)
weld = weld.ravel()
fn = np.cross(N[T_ALL[:, 1]] - N[T_ALL[:, 0]], N[T_ALL[:, 2]] - N[T_ALL[:, 0]])
acc = np.zeros((weld.max() + 1, 3))
for k in range(3):
    np.add.at(acc, weld[T_ALL[:, k]], fn)
NORMAL = acc[weld]
NORMAL /= np.maximum(np.linalg.norm(NORMAL, axis=1, keepdims=True), 1e-12)


def lin(r, g, b):
    c = np.array([r, g, b]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def near(points, targets):
    """Distância de cada ponto ao alvo mais próximo."""
    out = np.full(len(points), np.inf)
    for i in range(0, len(targets), 256):
        d = np.linalg.norm(points[:, None, :] - targets[None, i:i + 256, :], axis=2).min(axis=1)
        out = np.minimum(out, d)
    return out


SKIN, IRIS = lin(222, 172, 148), lin(112, 78, 46)
# Linha do cabelo: altura mínima (cm) em função da profundidade z, da nuca à testa; orelhas ficam de fora.
HAIRLINE_Z, HAIRLINE_Y = [-10, -4, -2, 2.4, 4, 5.5, 7.5, 13], [-4, -4, 5.5, 5.5, 4.5, 8.5, 10.3, 11.5]
EAR_X, EAR_TOP, HAIR_CM = 9.6, 7.0, 1.0
COL = np.tile(SKIN, (len(N), 1))  # pele
SKIN_V = np.arange(0, 11248)
# Lábios: perto da borda da cavidade da boca (os vértices da pele que os polígonos da cavidade usam).
border = N[np.intersect1d(np.unique(tris(11144, 13226)), np.arange(9409))]
assert len(border) > 20, len(border)
lip = 1 - smooth((near(N[SKIN_V], border) - 0.6) / 0.8)
COL[SKIN_V] += (lin(168, 84, 84) - COL[SKIN_V]) * (0.9 * lip)[:, None]
# Sobrancelhas: faixa em volta dos pontos 17–21 e 22–26 (ordem iBUG) do molde já embutido no app.
buf = (ROOT / "frontend/src/assets/ict-face.bin").read_bytes()
LM = json.loads(buf[4:4 + struct.unpack("<I", buf[:4])[0]])["landmarks"]
for a, b in ((17, 22), (22, 27)):
    line = np.concatenate([np.linspace(N[LM[i]], N[LM[i + 1]], 12) for i in range(a, b - 1)])
    brow = 1 - smooth((near(N[SKIN_V], line) - 0.15) / 0.35)
    COL[SKIN_V] += (lin(48, 33, 25) - COL[SKIN_V]) * (0.9 * brow)[:, None]
# Um pouco de rubor nas bochechas e sombra na órbita.
for s in (-1, 1):
    eye = N[21451:23021].mean(axis=0) if s > 0 else N[23021:24591].mean(axis=0)
    cheek = eye + np.array([s * 1.0, -4.0, -0.5])
    blush = np.exp(-(np.linalg.norm(N[SKIN_V] - cheek, axis=1) / 2.2) ** 2)
    COL[SKIN_V] += (lin(214, 140, 128) - COL[SKIN_V]) * (0.35 * blush)[:, None]
    shade = np.exp(-(np.linalg.norm(N[SKIN_V] - eye, axis=1) / 2.0) ** 2)
    COL[SKIN_V] *= (1 - 0.18 * shade)[:, None]
# Cavidade da boca escurece para o fundo; órbitas rosadas.
z = N[11248:13294, 2]
COL[11248:13294] = lin(120, 44, 48)[None, :] * (0.25 + 0.75 * smooth((z - z.min()) / (z.max() - z.min())))[:, None]
COL[13294:14062] = lin(150, 88, 88)
# A cor da pele vai no material (o seletor de cor do app troca o tom); os vértices guardam a razão.
COL[:14062] /= SKIN
COL[14062:17039] = lin(196, 98, 108)  # gengiva e língua
COL[17039:21451] = lin(236, 230, 214)  # dentes
IRIS_COL = np.ones((len(N), 3))
iris_v = np.zeros(len(N), bool)
for a in (21451, 23021):  # globos: esclera [a, a+770), disco da íris [a+770, a+1570)
    # A esclera é uma esfera fechada que cobre o disco da íris (no ICT a córnea é translúcida):
    # íris e pupila vão pintadas na própria esclera, pelo ângulo até o eixo do olho.
    sclera, disc = N[a:a + 770], N[a + 770:a + 1570]
    centre = sclera.mean(axis=0)
    axis = disc.mean(axis=0) - centre
    axis /= np.linalg.norm(axis)
    v = sclera - centre
    along = v @ axis
    side = v - along[:, None] * axis
    radial = 0.48 * np.linalg.norm(v, axis=1).mean()  # íris humana: quase metade do raio do globo
    r = np.where(along > 0, np.linalg.norm(side, axis=1) / radial, 9)
    fibre = 0.9 + 0.1 * np.cos(np.arctan2(side[:, 1], side[:, 0]) * 40)
    white = lin(236, 232, 226)[None, :] * (1 - 0.25 * smooth((r - 1.6) / 1.2))[:, None]
    # A íris é uma peça à parte, com a cor no material (trocável no app); na esclera, a borda
    # da íris fica como o anel escuro do limbo.
    ratio = np.repeat((fibre * (1 - 0.6 * smooth((r - 0.75) / 0.25)))[:, None], 3, axis=1)
    ratio[r < 0.33] = 0.03
    IRIS_COL[a:a + 770] = ratio
    iris_v[a:a + 770] = r < 1
    COL[a:a + 770] = np.where((r < 1)[:, None], lin(40, 34, 30)[None, :], white)
    COL[a + 770:a + 1570] = lin(8, 6, 6)
# Fora: fluido lacrimal, "eye blend" e oclusão (no ICT são peças para material translúcido).
EYES = tris(21496, 24692)
in_iris = iris_v[EYES].all(axis=1)

# ── Cabelo: uma casca sobre o couro cabeludo; cada vértice herda as formas do vértice de origem ──
SCALP = N[:11248]
hairline = np.interp(SCALP[:, 2], HAIRLINE_Z, HAIRLINE_Y)
above = (SCALP[:, 1] - hairline) * ((np.abs(SCALP[:, 0]) < EAR_X) | (SCALP[:, 1] > EAR_TOP))  # cm acima da linha do cabelo
SKIN_T, SKIN_TT = tris(0, 11144), tris(0, 11144, faces_t)
haired = (above[SKIN_T] > 0).any(axis=1)
src = np.unique(SKIN_T[haired])
new = np.full(11248, -1)
new[src] = np.arange(len(N), len(N) + len(src))
N = np.vstack([N, SCALP[src] + NORMAL[src] * (0.03 + HAIR_CM * smooth(above[src] / 1.5))[:, None]])
NORMAL = np.vstack([NORMAL, NORMAL[src]])
# A franja: o material corta onde (alfa do vértice × alfa dos fios) < 0,5, então a borda sai em fios
# e não no serrilhado dos triângulos.
HAIR_COL = np.ones((len(N), 4))
HAIR_COL[new[src], 3] = np.clip(0.5 + 0.5 * above[src], 0, 1)
COL = np.vstack([COL, np.ones((len(src), 3))])
IRIS_COL = np.vstack([IRIS_COL, np.ones((len(src), 3))])
for n in NAMES:
    shapes[n] = np.vstack([shapes[n], shapes[n][src]])

# ── Cílios: as 6 tiras de cada olho, com a textura de fios atravessada da raiz à ponta ──
UV = VT.copy()
COL[25351:26719] = 1
for (a, b), eye in (((25304, 25844), N[21451:22221].mean(axis=0)), ((25844, 26384), N[23021:23791].mean(axis=0))):
    root = {}

    def find(x):
        while root.setdefault(x, x) != x:
            root[x] = root[root[x]]
            x = root[x]
        return x

    for f in faces[a:b]:
        for v in f[1:]:
            root[find(v)] = find(f[0])
    strips = {}
    for f, t in zip(faces[a:b], faces_t[a:b]):
        strips.setdefault(find(f[0]), set()).update(zip(f, t))
    assert len(strips) == 6, len(strips)
    for pairs in strips.values():
        v, t = np.array(sorted(pairs)).T
        along, across = VT[t, 0], VT[t, 1]
        across = (across - across.min()) / (across.max() - across.min())
        far = np.linalg.norm(N[v] - eye, axis=1)
        if far[across < 0.5].mean() > far[across > 0.5].mean():
            across = 1 - across  # a raiz é a borda mais perto do globo
        UV[t] = np.stack([(along - along.min()) / (along.max() - along.min()), across], axis=1)

# ── Texturas, feitas aqui mesmo (o ICT-FaceKit não traz nenhuma) ──
rng = np.random.default_rng(7)


def band(size, lo, hi):
    """Ruído que se repete nas bordas, só com ondas entre `lo` e `hi` ciclos por lado."""
    f = np.fft.fftfreq(size) * size
    r = np.hypot(*np.meshgrid(f, f))
    x = np.fft.ifft2(np.fft.fft2(rng.standard_normal((size, size))) * ((r >= lo) & (r <= hi))).real
    return x / x.std()


def png(pixels, mode):
    out = io.BytesIO()
    Image.fromarray(pixels, mode).save(out, "PNG", optimize=True)
    return np.frombuffer(out.getvalue(), np.uint8)


def normal_map(height):
    gx = np.roll(height, -1, 1) - np.roll(height, 1, 1)
    gy = np.roll(height, -1, 0) - np.roll(height, 1, 0)
    n = np.dstack([-gx / gx.std(), -gy / gy.std(), np.full_like(height, 2.0)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return png(np.round((n * 0.5 + 0.5) * 255).astype(np.uint8), "RGB")


PORES = normal_map(band(512, 30, 70) + 0.35 * band(512, 8, 16))  # poros finos + leve ondulação da pele
# Fios: ruído esticado numa direção (as coordenadas de textura da cabeça correm de cima para baixo).
f = np.fft.fftfreq(512) * 512
fx, fy = np.meshgrid(f, f)
strands = np.fft.ifft2(np.fft.fft2(rng.standard_normal((512, 512))) * ((np.abs(fx) > 25) & (np.abs(fx) < 90) & (np.abs(fy) < 4))).real
strands /= strands.std()
STRANDS = normal_map(strands)
lit = np.clip(0.8 + 0.12 * strands, 0.5, 1)
HAIR = png(np.round(255 * np.dstack([lit, lit, lit, np.clip(0.78 + 0.16 * strands, 0.5, 1)])).astype(np.uint8), "RGBA")
blotch = np.clip(band(256, 8, 24), -2, 2)[:, :, None]
MOTTLE = png(np.round(255 * (0.94 - 0.022 * blotch * np.array([0.3, 1.0, 1.1]))).astype(np.uint8), "RGB")
big = Image.new("L", (2048, 512), 0)
pen = ImageDraw.Draw(big)
for i in range(64):
    x = (i + rng.random()) / 64 * 2048
    tip, lean = 512 * (0.55 + 0.45 * rng.random()), 70 * (rng.random() - 0.5)
    for wrap in (-2048, 0, 2048):
        pen.polygon([(x - 7 + wrap, 0), (x + 7 + wrap, 0), (x + lean + wrap, tip)], fill=255)
alpha = np.asarray(big.resize((512, 128), Image.LANCZOS))
LASHES = png(np.dstack([np.full((128, 512, 3), 255, np.uint8), alpha]), "RGBA")
IMAGES = [PORES, MOTTLE, LASHES, STRANDS, HAIR]


def tiled(index, times, **kw):
    return {"index": index, "extensions": {"KHR_texture_transform": {"scale": [times, times]}}, **kw}


PARTS = [
    dict(name="pele", T=tris(0, 14034), TT=tris(0, 14034, faces_t), rough=0.55, col=COL, base=SKIN.tolist(),
         colour=tiled(1, 3), normal=tiled(0, 6, scale=0.3)),
    dict(name="boca", T=tris(14034, 21496), rough=0.35, col=COL),
    dict(name="olhos", T=EYES[~in_iris], rough=0.12, col=COL),
    dict(name="rm_iris", T=EYES[in_iris], rough=0.12, col=IRIS_COL, base=IRIS.tolist()),
    dict(name="rm_cabelo", T=new[SKIN_T[haired]], TT=SKIN_TT[haired], rough=0.5, col=HAIR_COL, base=lin(52, 33, 22).tolist(),
         colour=tiled(4, 3), normal=tiled(3, 3, scale=1.0), cut=True),
    dict(name="rm_cilios", T=tris(25304, 26384), TT=tris(25304, 26384, faces_t), rough=0.6, col=COL,
         base=[0.012, 0.009, 0.007], colour={"index": 2}, blend=True),
]

# ── glTF ──
chunks, views, accessors, prims, materials = [], [], [], [], []


def view(data, target=None):
    data = data.tobytes()
    at = sum(len(c) for c in chunks)
    chunks.append(data + b"\0" * (-len(data) % 4))
    views.append({"buffer": 0, "byteOffset": at, "byteLength": len(data), **({"target": target} if target else {})})
    return len(views) - 1


def accessor(**kw):
    accessors.append(kw)
    return len(accessors) - 1


for p in PARTS:
    T = p["T"]
    if "TT" in p:  # um vértice por par (posição, coordenada de textura): as emendas repetem a posição
        key, inv = np.unique(T.astype(np.int64) * len(UV) + p["TT"], return_inverse=True)
        used, I = key // len(UV), inv.reshape(T.shape)
    else:
        used, inv = np.unique(T, return_inverse=True)
        I = inv.reshape(T.shape)
    I = I.astype(np.uint16 if len(used) < 65536 else np.uint32)
    xyz = (N[used] * CM).astype(np.float32)
    attrs = {
        "POSITION": accessor(bufferView=view(xyz, 34962), componentType=5126, count=len(used), type="VEC3",
                             min=xyz.min(axis=0).tolist(), max=xyz.max(axis=0).tolist()),
        "NORMAL": accessor(bufferView=view(NORMAL[used].astype(np.float32), 34962), componentType=5126, count=len(used), type="VEC3"),
        "COLOR_0": accessor(bufferView=view(np.clip(p["col"][used], 0, 1).astype(np.float32), 34962), componentType=5126, count=len(used),
                            type=f"VEC{p['col'].shape[1]}"),
    }
    if "TT" in p:
        attrs["TEXCOORD_0"] = accessor(bufferView=view(UV[key % len(UV)].astype(np.float32), 34962), componentType=5126, count=len(used), type="VEC2")
    targets = []
    for n in NAMES:
        # Inteiros de 16 bits normalizados (KHR_mesh_quantization): passo de 30 µm, metade do tamanho.
        d = np.round(shapes[n][used] * CM * 32767).astype(np.int16)
        moved = np.flatnonzero(np.abs(d).max(axis=1) > 0)
        acc = {"componentType": 5122, "normalized": True, "count": len(used), "type": "VEC3", "min": [0.0, 0.0, 0.0], "max": [0.0, 0.0, 0.0]}
        if len(moved):
            wide = len(used) > 65535
            acc["sparse"] = {
                "count": len(moved),
                "indices": {"bufferView": view(moved.astype(np.uint32 if wide else np.uint16)), "componentType": 5125 if wide else 5123},
                "values": {"bufferView": view(d[moved])},
            }
            acc["min"], acc["max"] = (d.min(axis=0) / 32767).tolist(), (d.max(axis=0) / 32767).tolist()
        targets.append({"POSITION": accessor(**acc)})
    pbr = {"baseColorFactor": p.get("base", [1.0, 1.0, 1.0]) + [1.0], "metallicFactor": 0, "roughnessFactor": p["rough"]}
    if "colour" in p:
        pbr["baseColorTexture"] = p["colour"]
    materials.append({
        "name": p["name"], "pbrMetallicRoughness": pbr,
        **({"normalTexture": p["normal"]} if "normal" in p else {}),
        **({"alphaMode": "BLEND", "doubleSided": True} if p.get("blend") else {}),
        **({"alphaMode": "MASK", "alphaCutoff": 0.5} if p.get("cut") else {}),
    })
    prims.append({
        "attributes": attrs, "targets": targets, "material": len(materials) - 1,
        "indices": accessor(bufferView=view(I, 34963), componentType=5123 if I.dtype == np.uint16 else 5125, count=I.size, type="SCALAR"),
    })

images = [{"bufferView": view(i), "mimeType": "image/png"} for i in IMAGES]
blob = b"".join(chunks)
gltf = {
    "asset": {"version": "2.0", "generator": "Gerador3D build-model-head.py",
              "copyright": "Geometria e expressões: ICT-FaceKit, USC Institute for Creative Technologies, licença MIT"},
    "extensionsUsed": ["KHR_mesh_quantization", "KHR_texture_transform"], "extensionsRequired": ["KHR_mesh_quantization"],
    # Enquadramento: é um busto, então o app o mostra um pouco menor e mais baixo (cabe o cabelo).
    "scene": 0, "scenes": [{"nodes": [0], "extras": {"fit": 1.25, "lift": -0.13}}], "nodes": [{"mesh": 0, "name": "RostoModelo"}],
    "meshes": [{"name": "RostoModelo", "primitives": prims, "weights": [0.0] * len(NAMES), "extras": {"targetNames": NAMES}}],
    "materials": materials, "images": images, "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
    "textures": [{"source": i, "sampler": 0} for i in range(len(images))], "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}],
}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
OUT.parent.mkdir(parents=True, exist_ok=True)
with open(OUT, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(blob)))
    f.write(struct.pack("<I4s", len(js), b"JSON") + js)
    f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
assert MOTTLE is not None and np.isfinite(N).all() and np.isfinite(COL).all() and np.isfinite(NORMAL).all()
print(OUT, f"{OUT.stat().st_size / 1e6:.1f} MB", len(NAMES), "formas", [(p["name"], len(np.unique(p["T"]))) for p in PARTS])
print("controles de formato, maior deslocamento em cm:", [round(float(np.abs(shapes[f"id{i}"]).max()), 2) for i in range(IDENT)])
