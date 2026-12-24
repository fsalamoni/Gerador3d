"""Gera frontend/src/assets/ict-face.bin a partir do ICT-FaceKit (USC, licença MIT).

Uso: python scripts/build-ict-face.py <pasta com vertex_indices.json e os .obj de FaceXModel>
Fonte: https://github.com/USC-ICT/ICT-FaceKit/tree/master/FaceXModel   (requer numpy)

Formato: uint32 tamanho do JSON | JSON | (alinhado a 4) blocos binários citados no JSON
como [offset, quantidade]. As expressões ficam esparsas: índices uint16 + deltas int16.
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parents[1] / "frontend/src/assets/ict-face.bin"
IDX = json.loads((SRC / "vertex_indices.json").read_text())


def verts(name):
    return np.array([l.split()[1:4] for l in open(SRC / f"{name}.obj") if l.startswith("v ")], float)


N = verts("generic_neutral_mesh")
faces = [
    [int(x.split("/")[0]) - 1 for x in l.split()[1:]]
    for l in open(SRC / "generic_neutral_mesh.obj") if l.startswith("f ")
]
D = {e: verts(e) - N for e in IDX["expressions"]}


def tris(a, b):
    return np.array([[f[0], f[i], f[i + 1]] for f in faces[a:b] for i in range(1, len(f) - 1)])


def our_name(n):
    """O projeto espelha o usuário: 'Left' é o lado −x; no ICT, _L é o +x."""
    swap = {"jawLeft": "jawRight", "jawRight": "jawLeft", "mouthLeft": "mouthRight", "mouthRight": "mouthLeft"}
    if n[:-2] in ("browInnerUp", "cheekPuff"):
        return n[:-2]
    return n[:-2] + ("Right" if n[-1] == "L" else "Left") if n[-2] == "_" else swap.get(n, n)


shapes = {}
for e, d in D.items():
    shapes[our_name(e)] = shapes.get(our_name(e), 0) + d
assert len(shapes) == 51

# Polígonos por parte (tabela do README do ICT).
skin, socket = tris(0, 11144), tris(11144, 13226)
gums_tongue, teeth = tris(14034, 17006), tris(17006, 21496)


def front(x, y, T, mask=None):
    """Triângulo da frente (maior z) sob cada ponto: (z, delta y de jawOpen)."""
    A, B, C = N[T[:, 0]], N[T[:, 1]], N[T[:, 2]]
    den = (B[:, 1] - C[:, 1]) * (A[:, 0] - C[:, 0]) + (C[:, 0] - B[:, 0]) * (A[:, 1] - C[:, 1])
    den = np.where(np.abs(den) < 1e-12, np.nan, den)
    u = ((B[:, 1] - C[:, 1]) * (x - C[:, 0]) + (C[:, 0] - B[:, 0]) * (y - C[:, 1])) / den
    v = ((C[:, 1] - A[:, 1]) * (x - C[:, 0]) + (A[:, 0] - C[:, 0]) * (y - C[:, 1])) / den
    w = 1 - u - v
    ok = (u >= -1e-9) & (v >= -1e-9) & (w >= -1e-9)
    if not ok.any():
        return None
    k = np.where(ok)[0]
    z = u[k] * A[k, 2] + v[k] * B[k, 2] + w[k] * C[k, 2]
    i = z.argmax()
    j = shapes["jawOpen"][T[k[i]], 1] @ [u[k[i]], v[k[i]], w[k[i]]]
    return z[i], j


near = skin[(np.abs(N[skin][:, :, 0]) < 3.2).all(1) & (N[skin][:, :, 1] > -5.5).all(1)
            & (N[skin][:, :, 1] < -1.5).all(1) & (N[skin][:, :, 2] > 6).all(1)]
# Costura dos lábios: onde a superfície visível passa do lábio de cima ao de baixo.
seam = []
for x in np.linspace(-2.4, 2.4, 25):
    ys = np.linspace(-2.6, -4.4, 361)
    prev = None
    for y in ys:
        h = front(x, y, near)
        if h and prev and prev[1] > -1.2 and h[1] < prev[1] - 0.6:
            seam.append([x, y, max(h[0], prev[0])])
            break
        prev = h or prev
lm = IDX["idx_to_landmark_verts"]
seam = [N[lm[48]].tolist(), *seam, N[lm[54]].tolist()]
print("costura:", len(seam), np.round(seam, 2).tolist())

# Pele escondida atrás dos lábios vira parte do interior da boca.
hidden = np.zeros(len(N), bool)
for i in np.unique(near):
    h = front(N[i, 0], N[i, 1], near)
    hidden[i] = h is not None and h[0] > N[i, 2] + 0.03 and -4.6 < N[i, 1] < -2.45  # fora: narinas
inner_mask = hidden[skin].any(1) & (np.abs(N[skin][:, :, 0]) < 2.3).all(1)
inner = np.vstack([skin[inner_mask], socket])
skin = skin[~hidden[skin].any(1)]

# Lábio de cima (+1) ou de baixo (−1): pelo movimento ao abrir a boca, porque perto da
# costura as duas superfícies se cruzam em altura.
sx, sy = np.array(seam)[:, 0], np.array(seam)[:, 1]
lips = {1: [], -1: []}
for i in np.unique(near):
    x, y = N[i, 0], N[i, 1]
    if hidden[i] or abs(x) > 2.9:
        continue
    d = y - np.interp(x, sx, sy)
    side = np.sign(d) or 1
    if abs(d) < 0.6 and abs(x) < 2.4:
        a, b = front(x, y - d + 0.6, near), front(x, y - d - 0.6, near)
        side = 1 if shapes["jawOpen"][i, 1] > (a[1] + b[1]) / 2 else -1
    lips[int(side)].append(int(i))


def loops(T):
    edges = {(t[a], t[(a + 1) % 3]) for t in T.tolist() for a in range(3)}
    nxt = {a: b for a, b in edges if (b, a) not in edges}
    out = []
    while nxt:
        c, l = next(iter(nxt)), []
        while c in nxt:
            l.append(c)
            c = nxt.pop(c)
        out.append(l)
    return out


eyes = [l for l in loops(tris(0, 9230)) if len(l) == 42]
eyes.sort(key=lambda l: N[l][:, 0].mean())  # Left (−x) primeiro
assert len(eyes) == 2


# No ICT, gengiva e língua são uma malha só. A língua é o que se move com a mandíbula
# e fica dentro da arcada de baixo (contorno medido na vista de cima).
c = N[gums_tongue].mean(1)
half = 1.95 * np.sqrt(np.clip(1 - (np.clip(c[:, 2] - 4.8, 0, None) / 4.95) ** 2, 0, 1))
is_tongue = (shapes["jawOpen"][gums_tongue][:, :, 1].mean(1) < -0.2) & (np.abs(c[:, 0]) < half) & (c[:, 2] > 3.3)
tongue, gums = gums_tongue[is_tongue], gums_tongue[~is_tongue]
canines = [list(range(a, b + 1)) for a, b in ((17895, 17990), (18295, 18390), (20079, 20168), (20529, 20618))]

parts = {"skin": skin, "inner": inner, "gums": gums, "tongue": tongue, "teeth": teeth}
used = np.unique(np.concatenate([p.ravel() for p in parts.values()] + [np.array(lm), np.array(sum(eyes, []))]))
remap = -np.ones(len(N), int)
remap[used] = np.arange(len(used))

blob, head = bytearray(), {"landmarks": remap[lm].tolist(), "seam": np.round(seam, 5).tolist(),
                           "upperLip": remap[lips[1]].tolist(), "lowerLip": remap[lips[-1]].tolist(),
                           "eyes": [remap[l].tolist() for l in eyes],
                           "canines": [remap[c].tolist() for c in canines]}


def put(arr, dtype):
    while len(blob) % 4:
        blob.append(0)
    at = len(blob)
    blob.extend(np.asarray(arr, dtype).tobytes())
    return [at, int(np.asarray(arr).size)]


head["positions"] = put(N[used], "<f4")
head["parts"] = {k: put(remap[t], "<u2") for k, t in parts.items()}
head["scale"] = 5 / 32767
head["shapes"] = {}
for name, d in shapes.items():
    d = d[used]
    k = np.where(np.linalg.norm(d, axis=1) > 0.004)[0]
    head["shapes"][name] = [put(k, "<u2"), put(np.round(d[k] / head["scale"]), "<i2")]
js = json.dumps(head, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_bytes(struct.pack("<I", len(js)) + js + blob)
print({k: len(t) for k, t in parts.items()}, "vértices", len(used), "bytes", OUT.stat().st_size)
