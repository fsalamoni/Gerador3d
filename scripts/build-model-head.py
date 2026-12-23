"""Gera frontend/public/models/rosto-modelo.glb: a cabeça humana do ICT-FaceKit (USC, licença MIT)
inteira, com as 51 expressões ARKit de fábrica em todas as partes (pele, cavidade da boca,
gengiva, língua, dentes, globos oculares). É o "rosto modelo" do app: não passa pelo rig,
já vem com os morphs nomeados como o driver ao vivo espera.

O ICT-FaceKit não traz textura de pele: as cores aqui são por vértice, pintadas por este script
(tom de pele, lábios, sobrancelhas, íris e pupila). É o que mais separa o resultado de uma foto.

Uso: python scripts/build-model-head.py <pasta FaceXModel do ICT-FaceKit>   (requer numpy)
Fonte: https://github.com/USC-ICT/ICT-FaceKit/tree/master/FaceXModel
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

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


def tris(a, b):
    return np.array([[f[0], f[i], f[i + 1]] for f in faces[a:b] for i in range(1, len(f) - 1)])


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
# Formato do rosto: os primeiros modos de identidade do ICT (os de maior variância), como morphs
# "id0"…; o driver ao vivo só toca nos nomes ARKit, então eles ficam onde a receita os puser.
IDENT = 16
for i in range(IDENT):
    shapes[f"id{i}"] = verts(f"identity{i:03d}") - N
NAMES += [f"id{i}" for i in range(IDENT)]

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
# Fora: fluido lacrimal, "eye blend", oclusão e cílios. No ICT são peças para material translúcido
# ou textura com transparência; sólidos, os cílios viram uma faixa preta grossa em volta do olho.
EYES = tris(21496, 24692)
in_iris = iris_v[EYES].all(axis=1)
WHITE = [1.0, 1.0, 1.0]
PARTS = [
    ("pele", tris(0, 14034), 0.62, COL, SKIN.tolist()),
    ("boca", tris(14034, 21496), 0.35, COL, WHITE),
    ("olhos", EYES[~in_iris], 0.12, COL, WHITE),
    ("iris", EYES[in_iris], 0.12, IRIS_COL, IRIS.tolist()),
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


for name, T, rough, colour, base in PARTS:
    used = np.unique(T)
    local = np.full(len(N), -1)
    local[used] = np.arange(len(used))
    P = (N[used] * CM).astype(np.float32)
    attrs = {
        "POSITION": accessor(bufferView=view(P, 34962), componentType=5126, count=len(used), type="VEC3",
                             min=P.min(axis=0).tolist(), max=P.max(axis=0).tolist()),
        "NORMAL": accessor(bufferView=view(NORMAL[used].astype(np.float32), 34962), componentType=5126, count=len(used), type="VEC3"),
        "COLOR_0": accessor(bufferView=view(np.clip(colour[used], 0, 1).astype(np.float32), 34962), componentType=5126, count=len(used), type="VEC3"),
    }
    targets = []
    for n in NAMES:
        # Inteiros de 16 bits normalizados (KHR_mesh_quantization): passo de 30 µm, metade do tamanho.
        d = np.round(shapes[n][used] * CM * 32767).astype(np.int16)
        moved = np.flatnonzero(np.abs(d).max(axis=1) > 0)
        acc = {"componentType": 5122, "normalized": True, "count": len(used), "type": "VEC3", "min": [0.0, 0.0, 0.0], "max": [0.0, 0.0, 0.0]}
        if len(moved):
            # Esparso: só 13% dos deslocamentos são diferentes de zero.
            wide = len(used) > 65535
            acc["sparse"] = {
                "count": len(moved),
                "indices": {"bufferView": view(moved.astype(np.uint32 if wide else np.uint16)), "componentType": 5125 if wide else 5123},
                "values": {"bufferView": view(d[moved])},
            }
            acc["min"], acc["max"] = (d.min(axis=0) / 32767).tolist(), (d.max(axis=0) / 32767).tolist()
        targets.append({"POSITION": accessor(**acc)})
    I = local[T].astype(np.uint16 if len(used) < 65536 else np.uint32)
    materials.append({"name": name, "pbrMetallicRoughness": {"baseColorFactor": base + [1.0], "metallicFactor": 0, "roughnessFactor": rough}})
    prims.append({
        "attributes": attrs, "targets": targets, "material": len(materials) - 1,
        "indices": accessor(bufferView=view(I, 34963), componentType=5123 if I.dtype == np.uint16 else 5125, count=I.size, type="SCALAR"),
    })

blob = b"".join(chunks)
gltf = {
    "asset": {"version": "2.0", "generator": "Gerador3D build-model-head.py",
              "copyright": "Geometria e expressões: ICT-FaceKit, USC Institute for Creative Technologies, licença MIT"},
    "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
    "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0, "name": "RostoModelo"}],
    "meshes": [{"name": "RostoModelo", "primitives": prims, "weights": [0.0] * len(NAMES), "extras": {"targetNames": NAMES}}],
    "materials": materials, "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}],
}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
OUT.parent.mkdir(parents=True, exist_ok=True)
with open(OUT, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(blob)))
    f.write(struct.pack("<I4s", len(js), b"JSON") + js)
    f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
assert np.isfinite(N).all() and np.isfinite(COL).all() and np.isfinite(NORMAL).all()
print(OUT, f"{OUT.stat().st_size / 1e6:.1f} MB", len(NAMES), "formas", [(n, len(np.unique(t))) for n, t, *_ in PARTS])
print("modos de identidade, maior deslocamento em cm:", [round(float(np.abs(shapes[f"id{i}"]).max()), 2) for i in range(IDENT)])
