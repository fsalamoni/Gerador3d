"""Cabeça de ave de rapina feita do zero, para testar a espécie "Ave (bico)" (não achei modelo
de ave de licença livre). Campo de distância + marching cubes; olha para +Z, Y para cima. Tem o
que o rig de focinho procura: vinco esculpido entre as duas metades do bico e globos oculares
esculpidos dentro de uma órbita.

Uso: python scripts/build-test-bird.py <saida.glb>   (requer numpy, scikit-image, trimesh)
"""
import json
import struct
import sys
import numpy as np
from skimage import measure
import trimesh

OUT = sys.argv[1]
H = 0.0025
xs = np.arange(-0.2, 0.2 + H, H)
ys = np.arange(-0.2, 0.16 + H, H)
zs = np.arange(-0.2, 0.32 + H, H)
X, Y, Z = np.meshgrid(xs, ys, zs, indexing='ij')


def ell(c, r):
    q = np.sqrt(((X - c[0]) / r[0]) ** 2 + ((Y - c[1]) / r[1]) ** 2 + ((Z - c[2]) / r[2]) ** 2)
    return (q - 1) * min(r)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


skull = ell((0, 0, 0), (0.085, 0.09, 0.105))
neck = ell((0, -0.14, -0.04), (0.07, 0.14, 0.075))
chest = ell((0, -0.2, -0.04), (0.085, 0.07, 0.085))
body = smin(smin(skull, neck, 0.05), chest, 0.06)
brow = np.minimum(ell((0.055, 0.05, 0.055), (0.035, 0.014, 0.04)), ell((-0.055, 0.05, 0.055), (0.035, 0.014, 0.04)))
body = smin(body, brow, 0.02)

# Bico: seção elíptica que afina para a ponta e desce (gancho).
B0, BL = 0.05, 0.2
t = np.clip((Z - B0) / BL, 0, 1)
cy = -0.012 - 0.035 * t ** 2.2
rx = 0.045 * (1 - t) ** 0.75 + 0.002
ry = 0.04 * (1 - t) ** 0.7 + 0.002
beak = (np.sqrt((X / rx) ** 2 + ((Y - cy) / ry) ** 2) - 1) * np.minimum(rx, ry)
beak = np.maximum(beak, Z - (B0 + BL))
beak = np.maximum(beak, B0 - 0.05 - Z)
head = smin(body, beak, 0.015)

# Vinco da boca: fresta fina ao longo do bico, da ponta até o canto atrás do olho.
seam_y = cy - 0.3 * ry + 0.006 * np.sin(np.clip((Z - 0.03) / 0.12, 0, 1) * np.pi)
groove = np.maximum(np.abs(Y - seam_y) - 0.0022, -(head + 0.007))
groove = np.maximum(groove, 0.03 - Z)
head = np.maximum(head, -groove)

# Olhos: órbita cavada e globo dentro, virados para fora e para a frente.
EYES = [np.array([s * 0.062, 0.02, 0.052]) for s in (1, -1)]
for c in EYES:
    head = np.maximum(head, -ell(c, (0.021, 0.021, 0.021)))
    head = np.minimum(head, ell(c, (0.017, 0.017, 0.017)))

v, f, n, _ = measure.marching_cubes(head, 0, spacing=(H, H, H))
v += np.array([xs[0], ys[0], zs[0]])

# Cores por vértice.
col = np.tile(np.array([0.93, 0.92, 0.88]), (len(v), 1))            # cabeça branca
dark = np.array([0.22, 0.15, 0.1])
k = np.clip((-0.12 - v[:, 1]) / 0.05, 0, 1)[:, None]
col = col * (1 - k) + dark * k                                        # corpo escuro
tb = np.clip((v[:, 2] - B0) / BL, 0, 1)
cyb = -0.012 - 0.035 * tb ** 2.2
rxb = 0.045 * (1 - tb) ** 0.75 + 0.002
ryb = 0.04 * (1 - tb) ** 0.7 + 0.002
inbeak = (np.sqrt((v[:, 0] / rxb) ** 2 + ((v[:, 1] - cyb) / ryb) ** 2) < 1.12) & (v[:, 2] > B0 + 0.02)
col[inbeak] = np.array([0.95, 0.72, 0.12]) * (1 - 0.35 * tb[inbeak, None] ** 3)
for c in EYES:
    d = v - c
    r = np.linalg.norm(d, axis=1)
    eye = r < 0.0185
    look = np.array([np.sign(c[0]) * 0.8, 0.0, 0.6])
    look /= np.linalg.norm(look)
    ang = np.arccos(np.clip((d @ look) / np.maximum(r, 1e-9), -1, 1))
    col[eye] = np.array([0.9, 0.88, 0.8])
    col[eye & (ang < 0.75)] = np.array([0.95, 0.7, 0.1])
    col[eye & (ang < 0.3)] = np.array([0.03, 0.03, 0.03])
    socket = (r >= 0.0185) & (r < 0.024)
    col[socket] *= 0.55

rng = np.random.default_rng(7)
col = np.clip(col * (1 + 0.04 * rng.standard_normal((len(v), 1))), 0, 1)
rgba = np.concatenate([col, np.ones((len(v), 1))], axis=1)
mesh = trimesh.Trimesh(vertices=v, faces=f, vertex_colors=(rgba * 255).astype(np.uint8), process=False)
_ = mesh.vertex_normals
mesh.export(OUT)
print('ave', len(v), 'vertices', len(f), 'faces', 'bbox', mesh.bounds.round(3).tolist())
assert mesh.volume > 0, 'faces viradas para dentro'

# O trimesh grava sem material e o padrão do glTF é metal 1, que fica escuro sem ambiente.
b = open(OUT, 'rb').read()
n = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + n])
j['materials'] = [{'name': 'pena', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.8}}]
for m in j['meshes']:
    for pr in m['primitives']:
        pr['material'] = 0
s = json.dumps(j, separators=(',', ':')).encode()
s += b' ' * (-len(s) % 4)
rest = b[20 + n:]
open(OUT, 'wb').write(b[:8] + struct.pack('<I', 20 + len(s) + len(rest)) + struct.pack('<I', len(s)) + b'JSON' + s + rest)
