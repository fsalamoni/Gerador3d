"""Gera frontend/public/models/rosto-modelo.glb: a cabeça humana do ICT-FaceKit (USC, licença MIT)
inteira, com as 51 expressões ARKit de fábrica em todas as partes (pele, cavidade da boca,
gengiva, língua, dentes, globos oculares, cílios). É o "rosto modelo" do app: não passa pelo rig,
já vem com os morphs nomeados como o driver ao vivo espera.

O ICT-FaceKit traz geometria, expressões, modos de identidade e coordenadas de textura, mas
nenhuma textura. Tudo o que é cor, relevo e brilho aqui é pintado por este script: textura do
rosto (lábios, pelos de sobrancelha, linha dos cílios, sardas), mapa de brilho, poros, olhos
(veias, íris com fibras), sombra de reentrâncias calculada na malha, cabelo e cílios em fios.
Não há foto nem escaneamento de pele: é o que ainda separa o resultado de uma pessoa filmada.

Uso: python scripts/build-model-head.py <pasta FaceXModel do ICT-FaceKit>
Requer numpy, scipy, Pillow, trimesh e embreex (raios para a sombra de reentrâncias).
Fonte: https://github.com/USC-ICT/ICT-FaceKit/tree/master/FaceXModel
"""
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFilter
from scipy.spatial import cKDTree
from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator, splev, splprep

SRC = Path(sys.argv[1])
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend/public/models/rosto-modelo.glb"
IDX = json.loads((SRC / "vertex_indices.json").read_text())
LMK = IDX["idx_to_landmark_verts"]  # 68 pontos, ordem iBUG
CM = 0.01  # o ICT está em centímetros
rng = np.random.default_rng(7)

# Peças do ICT-FaceKit (README do projeto): faixas de vértices e de polígonos.
SKIN_V, FACE_V = 11248, 9409  # pele = rosto [0, 9409) + cabeça e pescoço [9409, 11248)
P_FACE, P_HEAD, P_SOCKETS, P_MOUTH = (0, 9230), (9230, 11144), (11144, 14034), (14034, 21496)
P_SCLERA, P_SHADOW, P_LASHES = ((21496, 22296), (23094, 23894)), (25048, 25304), ((25304, 25844), (25844, 26384))
EYE_V = (21451, 23021)  # cada globo: esclera [a, a+770), disco da íris [a+770, a+1570)


def verts(name):
    return np.array([l.split()[1:4] for l in open(SRC / f"{name}.obj") if l.startswith("v ")], float)


N = verts("generic_neutral_mesh")
RAW = len(N)
faces, faces_t = [], []
for l in open(SRC / "generic_neutral_mesh.obj"):
    if l.startswith("f "):
        faces.append([int(x.split("/")[0]) - 1 for x in l.split()[1:]])
        faces_t.append([int(x.split("/")[1]) - 1 for x in l.split()[1:]])
VT = np.array([l.split()[1:3] for l in open(SRC / "generic_neutral_mesh.obj") if l.startswith("vt ")], float)


def tris(a, b, of=faces):
    return np.array([[f[0], f[i], f[i + 1]] for f in of[a:b] for i in range(1, len(f) - 1)])


def our_name(n):
    """O projeto espelha o usuário: 'Left' é o lado −x; no ICT, _L é o +x."""
    swap = {"jawLeft": "jawRight", "jawRight": "jawLeft", "mouthLeft": "mouthRight", "mouthRight": "mouthLeft"}
    if n[:-2] in ("browInnerUp", "cheekPuff"):
        return n[:-2]
    return n[:-2] + ("Right" if n[-1] == "L" else "Left") if n[-2] == "_" else swap.get(n, n)


def lin(r, g, b):
    c = np.array([r, g, b]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def srgb8(c):
    c = np.clip(c, 0, 1)
    return np.round(255 * np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)).astype(np.uint8)


def smooth(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def near(points, targets):
    """Distância de cada ponto ao alvo mais próximo."""
    out = np.full(len(points), np.inf)
    for i in range(0, len(points), 4096):
        out[i:i + 4096] = np.linalg.norm(points[i:i + 4096, None, :] - targets[None, :, :], axis=2).min(axis=1)
    return out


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
cache = SRC / "_identity.npy"  # ler os 100 .obj leva mais de um minuto
if not cache.exists():
    np.save(cache, np.stack([verts(f"identity{i:03d}") - N for i in range(100)]).astype(np.float32))
MODES = np.load(cache).astype(float)
NECK = np.flatnonzero(N[:SKIN_V, 1] < -14)


def measures(V):
    L, skin = V[LMK], V[:SKIN_V]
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

# ── Traços de criatura: mais controles "idN", depois dos 16 de formato ──
# O ICT só tem gente. Cada traço aqui é um campo de deslocamento no espaço (cm), aplicado a todos os
# vértices que estão naquela região; por isso dentes, gengiva e língua acompanham a pele, e as 51
# expressões continuam valendo por cima. Peso 1 = traço moderado, 3 = extremo.
# A ordem é a de CREATURE_LABELS em frontend/src/components/ModelHeadPanel.tsx.
side = np.sign(N[:, 0])[:, None]
ear = smooth((np.abs(N[:, 0]) - 7.6) / 0.8) * (N[:, 1] > -3.5) * (N[:, 1] < 5.5) * (N[:, 2] < 5) * (np.arange(RAW) < SKIN_V)
brow_line = np.vstack([np.linspace(N[LMK[i]], N[LMK[i + 1]], 6) for i in (17, 18, 19, 20, 22, 23, 24, 25)] + [N[[LMK[21], LMK[22]]].mean(axis=0)[None]])
at_nose = np.exp(-(np.linalg.norm(N - N[LMK[30]], axis=1) / 2.2) ** 2)[:, None]
# Mandíbula: no meio o corte é na fenda da boca (o lábio de baixo vai, o de cima fica); para os lados a
# passagem é larga, senão fica um degrau atravessando a bochecha.
to_side = smooth((np.abs(N[:, 0]) - 2.8) / 2.5) * (np.arange(RAW) < SKIN_V)
below = smooth((-3.2 - N[:, 1]) / 1.2) * (1 - to_side) + smooth((-1.5 - N[:, 1]) / 4.5) * to_side
low_jaw = (below * smooth((N[:, 2] - 2) / 4) * smooth((N[:, 1] + 14) / 4))[:, None]
# Dentes de baixo: os que descem com a mandíbula (pela altura, pontas dos de cima entravam junto).
low_teeth = (np.arange(RAW) >= 17039) & (np.arange(RAW) < 21451) & (np.linalg.norm(shapes["jawOpen"], axis=1) > 0.3)
canine = np.exp(-((np.abs(N[:, 0]) - 1.85) / 0.3) ** 2) * smooth((N[:, 2] - 8.2) / 0.6) * smooth((N[:, 1] + 5.2) / 1.6) * low_teeth
muzzle = np.exp(-(np.linalg.norm(N - np.array([0, -2.0, 11.0]), axis=1) / 4.5) ** 2)[:, None]
# Chifres: dois pontos do alto da testa puxados para cima; a pele vira o chifre.
skin_only = np.arange(RAW) < SKIN_V
horn = np.zeros(RAW)
for sx in (-1, 1):
    base = N[np.argmin(np.linalg.norm(N[:SKIN_V] - [sx * 4.3, 12.0, 4.0], axis=1))]
    horn += np.exp(-(np.linalg.norm(N - base, axis=1) / 1.5) ** 2) * skin_only
CREATURE = [
    (ear * smooth((N[:, 1] - 0.5) / 3.5) ** 2)[:, None] * (side * [0.6, 0, 0] + [0, 2.0, -0.75]),                 # Orelhas pontudas
    ear[:, None] * 0.22 * (N - (side * [7.4, 0, 0] + [0, 1.0, 0.0])),                                              # Orelhas (tamanho)
    np.exp(-(near(N, brow_line) / 1.4) ** 2)[:, None] * [0, -0.18, 0.45],                                          # Arcada da testa
    low_jaw * (N * [0.04, 0, 0] + [0, 0, 0.6]),                                                                    # Mandíbula (para a frente)
    canine[:, None] * (side * [0.25, 0, 0] + [0, 1.3, 0.45]),                                                      # Presas
    at_nose * (N * [0.17, 0, 0] + [0, 0.15, -0.55]),                                                               # Nariz largo e chato
    at_nose * (N * [0.1, 0, 0] + [0, -0.45, 0.9]),                                                                 # Nariz comprido
    muzzle * [0, 0, 1.1],                                                                                          # Focinho curto
    ear[:, None] * (side * [-0.9, 0, 0] + [0, 2.6, -0.3]),                                                         # Orelhas no alto
    (horn ** 1.5)[:, None] * (side * [0.5, 0, 0] + [0, 2.3, -0.7]),                                                # Chifres
]
for i, delta in enumerate(CREATURE):
    shapes[f"id{IDENT + i}"] = delta
    NAMES.append(f"id{IDENT + i}")
HORNS = f"id{IDENT + len(CREATURE) - 1}"
print("traços de criatura:", NAMES[51 + IDENT:], "maior deslocamento (cm)", [float(np.abs(d).max().round(2)) for d in CREATURE])

# ── Normais, soldando por posição (as peças repetem os vértices na emenda) ──
T_ALL = tris(0, len(faces))
_, weld = np.unique(np.round(N, 4), axis=0, return_inverse=True)
weld = weld.ravel()


def normals(V):
    fn = np.cross(V[T_ALL[:, 1]] - V[T_ALL[:, 0]], V[T_ALL[:, 2]] - V[T_ALL[:, 0]])
    acc = np.zeros((weld.max() + 1, 3))
    for k in range(3):
        np.add.at(acc, weld[T_ALL[:, k]], fn)
    out = acc[weld]
    return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-12)


NORMAL = normals(N)
# As normais acompanham cada forma (sorriso marca o sulco, bochecha cheia pega luz): sem isso a
# luz fica a do rosto parado.
nshapes = {n: normals(N + shapes[n]) - NORMAL for n in NAMES}

# ── Sombra de reentrâncias (narinas, dobras da orelha, canto do olho): o app não tem luz ambiente
# com oclusão, então ela vai gravada na cor dos vértices da pele. ──
T_SOLID = tris(0, P_MOUTH[1])
hemi = rng.standard_normal((48, 3))
hemi[:, 2] = np.abs(hemi[:, 2]) + 0.35
hemi /= np.linalg.norm(hemi, axis=1, keepdims=True)


def exposure(V):
    """Fração do céu que cada vértice da pele enxerga (1 = aberto), olhando até 3 cm."""
    n = normals(V)[:SKIN_V]
    ref = np.where(np.abs(n[:, [1]]) < 0.9, [[0.0, 1.0, 0.0]], [[1.0, 0.0, 0.0]])
    t = np.cross(n, ref)
    t /= np.linalg.norm(t, axis=1, keepdims=True)
    b = np.cross(n, t)
    dirs = (hemi[None, :, [0]] * t[:, None] + hemi[None, :, [1]] * b[:, None] + hemi[None, :, [2]] * n[:, None]).reshape(-1, 3)
    start = np.repeat(V[:SKIN_V] + n * 0.03, len(hemi), axis=0)
    hit, ray, _ = trimesh.Trimesh(V, T_SOLID, process=False).ray.intersects_location(start, dirs, multiple_hits=False)
    blocked = np.zeros(len(start))
    blocked[ray] = np.clip(1 - np.linalg.norm(hit - start[ray], axis=1) / 3.0, 0, 1)
    return 1 - blocked.reshape(SKIN_V, -1).mean(axis=1)


# Com a boca fechada um lábio tapa o outro: vale a pose em que cada ponto está mais descoberto.
OPEN = np.maximum(exposure(N), exposure(N + shapes["jawOpen"]))
T_SKIN = tris(0, P_HEAD[1])
total, count = np.zeros(SKIN_V), np.zeros(SKIN_V)
for k in range(3):  # uma passada de média com os vizinhos tira o granulado dos 48 raios
    np.add.at(total, T_SKIN[:, k], OPEN[T_SKIN].mean(axis=1))
    np.add.at(count, T_SKIN[:, k], 1)
OPEN = 0.5 * OPEN + 0.5 * total / np.maximum(count, 1)
# Pele fina (orelha, asa do nariz, pálpebra): numa pessoa a luz atravessa e ela avermelha. O app não
# calcula isso, então a espessura (raio para dentro até sair do outro lado) vira um tom quente fixo
# na cor do vértice. É uma imitação: não muda com a direção da luz.
inward = -normals(N)[:SKIN_V]
hit, ray, _ = trimesh.Trimesh(N, T_SOLID, process=False).ray.intersects_location(N[:SKIN_V] + inward * 0.05, inward, multiple_hits=False)
THIN = np.zeros(SKIN_V)
THIN[ray] = 1 - smooth(np.linalg.norm(hit - N[:SKIN_V][ray], axis=1) / 0.9)
total, count = np.zeros(SKIN_V), np.zeros(SKIN_V)
for k in range(3):
    np.add.at(total, T_SKIN[:, k], THIN[T_SKIN].mean(axis=1))
    np.add.at(count, T_SKIN[:, k], 1)
THIN = total / np.maximum(count, 1)
print("pele fina: vértices acima de 0,5:", int((THIN > 0.5).sum()))
print("sombra de reentrâncias: mínimo", OPEN.min().round(2), "média", OPEN.mean().round(2))

# ── Cores por vértice (o que é suave: rubor, sombra da órbita, reentrâncias, cavidades) ──
SKIN, IRIS = lin(222, 172, 148), lin(112, 78, 46)
COL = np.tile(SKIN, (RAW, 1))
for s in (-1, 1):
    eye = N[21451:23021].mean(axis=0) if s > 0 else N[23021:24591].mean(axis=0)
    cheek = eye + np.array([s * 1.0, -4.0, -0.5])
    blush = np.exp(-(np.linalg.norm(N[:SKIN_V] - cheek, axis=1) / 2.2) ** 2)
    COL[:SKIN_V] += (lin(214, 140, 128) - COL[:SKIN_V]) * (0.35 * blush)[:, None]
    shade = np.exp(-(np.linalg.norm(N[:SKIN_V] - eye, axis=1) / 2.0) ** 2)
    COL[:SKIN_V] *= (1 - 0.08 * shade)[:, None]
nose = np.exp(-(np.linalg.norm(N[:SKIN_V] - N[LMK[30]], axis=1) / 1.6) ** 2)
ears = smooth((np.abs(N[:SKIN_V, 0]) - 8.6) / 1.5) * (N[:SKIN_V, 1] < 8)
COL[:SKIN_V] += (lin(216, 138, 124) - COL[:SKIN_V]) * (0.22 * nose + 0.3 * ears)[:, None]
# A sombra puxa para o vermelho, como a luz que atravessa a pele.
COL[:SKIN_V] *= (0.42 + 0.58 * OPEN[:, None]) ** np.array([0.8, 1.0, 1.05])
COL[:SKIN_V] *= 1 + THIN[:, None] * np.array([0.10, -0.14, -0.14])
z = N[11248:13294, 2]
COL[11248:13294] = lin(120, 44, 48)[None, :] * (0.25 + 0.75 * smooth((z - z.min()) / (z.max() - z.min())))[:, None]
COL[13294:14062] = lin(150, 88, 88)
# A cor da pele vai no material (o seletor de cor do app troca o tom); os vértices guardam a razão.
COL[:14062] /= SKIN
COL[14062:17039] = lin(196, 98, 108)  # gengiva e língua
COL[17039:21451] = lin(236, 230, 214)  # dentes
COL[21451:] = 1

# ── Texturas ──


def band(size, lo, hi):
    """Ruído que se repete nas bordas, só com ondas entre `lo` e `hi` ciclos por lado."""
    f = np.fft.fftfreq(size) * size
    r = np.hypot(*np.meshgrid(f, f))
    x = np.fft.ifft2(np.fft.fft2(rng.standard_normal((size, size))) * ((r >= lo) & (r <= hi))).real
    return x / x.std()


def streaks(size, lo, hi, across):
    """Ruído esticado na vertical da imagem: fios, vincos."""
    f = np.fft.fftfreq(size) * size
    fx, fy = np.meshgrid(f, f)
    x = np.fft.ifft2(np.fft.fft2(rng.standard_normal((size, size))) * ((np.abs(fx) > lo) & (np.abs(fx) < hi) & (np.abs(fy) < across))).real
    return x / x.std()


def encode(pixels, mode, jpeg=False):
    out = io.BytesIO()
    Image.fromarray(pixels, mode).save(out, "JPEG" if jpeg else "PNG", **({"quality": 90} if jpeg else {"optimize": True}))
    return np.frombuffer(out.getvalue(), np.uint8)


def normal_map(height):
    gx = np.roll(height, -1, 1) - np.roll(height, 1, 1)
    gy = np.roll(height, -1, 0) - np.roll(height, 1, 0)
    n = np.dstack([-gx / gx.std(), -gy / gy.std(), np.full_like(height, 2.0)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return encode(np.round((n * 0.5 + 0.5) * 255).astype(np.uint8), "RGB")


PORES = normal_map(band(512, 30, 70) + 0.35 * band(512, 8, 16))  # poros finos + leve ondulação da pele

# Rosto: as coordenadas de textura do ICT são uma planificação frontal limpa (ladrilho 0–1).
# Pintamos em pixels: coluna = u·W, linha = v·W (o glTF lê assim, sem inverter).
W = 2048
vuv = np.zeros((FACE_V, 2))
for f, t in zip(faces[P_FACE[0]:P_FACE[1]], faces_t[P_FACE[0]:P_FACE[1]]):
    vuv[f] = VT[t]
grid = np.stack(np.meshgrid((np.arange(512) + 0.5) / 512, (np.arange(512) + 0.5) / 512), axis=-1).reshape(-1, 2)
where = LinearNDInterpolator(vuv, N[:FACE_V])(grid)
gap = np.isnan(where[:, 0])
where[gap] = NearestNDInterpolator(vuv, N[:FACE_V])(grid[gap])


def enlarge(values):
    return np.asarray(Image.fromarray(values.astype(np.float32), "F").resize((W, W), Image.BILINEAR))


POS = np.dstack([enlarge(where[:, k].reshape(512, 512)) for k in range(3)])  # posição 3D (cm) de cada pixel da textura
PX = lambda i: vuv[LMK[i]] * W  # noqa: E731  ponto iBUG em pixels


def curve(points, closed, n=400):
    tck, _ = splprep(np.array(points).T, s=0, per=closed, k=min(3, len(points) - 1))
    return np.array(splev(np.linspace(0, 1, n), tck)).T


def stamp(draw_fn, blur):
    """Desenha em 2× e reduz: máscara suave de 0 a 1."""
    big = Image.new("L", (2 * W, 2 * W), 0)
    draw_fn(ImageDraw.Draw(big), 2)
    return np.asarray(big.resize((W, W), Image.LANCZOS).filter(ImageFilter.GaussianBlur(blur)), float) / 255


edge = np.minimum.reduce([*np.meshgrid(np.arange(W), np.arange(W)), *np.meshgrid(W - 1 - np.arange(W), W - 1 - np.arange(W))]) / W
inside = smooth((edge - 0.01) / 0.06)[:, :, None]  # na borda a textura vira pele lisa, para emendar com a cabeça

# Lábios: o contorno externo são os pontos 48–59; a cor acompanha o relevo esculpido.
lips_outline = curve([PX(i) for i in range(48, 60)] + [PX(48)], True)
LIPS = stamp(lambda d, k: d.polygon([tuple(p * k) for p in lips_outline], fill=255), 2.5)
mouth_edge = N[np.intersect1d(np.unique(tris(11144, 13226)), np.arange(FACE_V))]
SEAM = enlarge(near(POS[::4, ::4].reshape(-1, 3), mouth_edge).reshape(W // 4, W // 4))  # cm até a fenda da boca
upper = POS[:, :, 1] > N[[LMK[48], LMK[54]], 1].mean()
creases = streaks(W, 50, 220, 10)
lip_tone = lin(170, 82, 84) / SKIN
lip_colour = lip_tone[None, None, :] * (0.78 + 0.22 * smooth(SEAM / 0.45) - 0.03 * upper + 0.05 * np.clip(creases, -2, 2))[:, :, None]

# Sobrancelhas: pelos desenhados um a um ao longo dos pontos 17–21 e 22–26.
px_cm = np.linalg.norm(PX(26) - PX(22)) / np.linalg.norm(N[LMK[26]] - N[LMK[22]])


def brow(d, k):
    for ids in ((21, 20, 19, 18, 17), (22, 23, 24, 25, 26)):  # do nariz para a têmpora
        path = curve([PX(i) for i in ids], False, 200)
        for _ in range(800):
            i = int(rng.integers(0, 196))
            along = i / 196
            tangent = path[i + 3] - path[i]
            tangent /= np.linalg.norm(tangent)
            up = np.array([-tangent[1], tangent[0]])
            up *= 1 if up[1] > 0 else -1  # +v é para a testa
            off = rng.uniform(-1, 1)
            thick = px_cm * (0.42 - 0.26 * along) * (0.55 + 0.45 * min(1, along * 5))
            start = path[i] + up * off * thick - up * 0.1 * px_cm
            lift = np.radians(-off * 32 + 55 * max(0, 1 - along * 3.5))  # no começo os pelos sobem
            way = tangent * np.cos(lift) + up * np.sin(lift)
            end = start + way * px_cm * rng.uniform(0.28, 0.5) * (1 - 0.3 * along)
            d.line([tuple(start * k), tuple(end * k)], fill=int(rng.uniform(190, 255)), width=4)


BROWS = stamp(brow, 0.7)
BROW_SHADE = np.asarray(Image.fromarray((BROWS * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(9)), float) / 255

# Linha dos cílios: um traço escuro na borda das pálpebras (pontos 36–41 e 42–47).
eye_lines = [curve([PX(i) for i in ids] + [PX(ids[0])], True) for ids in (range(36, 42), range(42, 48))]
LINER = stamp(lambda d, k: [d.line([tuple(p * k) for p in line], fill=255, width=7) for line in eye_lines], 1.6)

# Sardas e pintas, mais no nariz e nas maçãs.
mid = np.exp(-((POS[:, :, 1] - N[LMK[30], 1]) / 3.0) ** 2) * (np.abs(POS[:, :, 0]) < 6.5)
chance = (mid / mid.sum()).ravel()


def freckle(d, k):
    for at in rng.choice(W * W, 260, p=chance):
        y, x = divmod(int(at), W)
        r = rng.uniform(1.2, 3.2) * k
        d.ellipse([x * k - r, y * k - r, x * k + r, y * k + r], fill=int(rng.uniform(60, 170)))


SPOTS = stamp(freckle, 0.8)

# Zonas de cor de retrato: testa mais amarela, queixo e buço mais frios; manchas pequenas de pigmento.
high = smooth((POS[:, :, 1] - N[LMK[19], 1] - 0.5) / 3.0)[:, :, None]
low = smooth((N[LMK[33], 1] - POS[:, :, 1]) / 3.0)[:, :, None]
zones = 1 + high * np.array([0.02, 0.0, -0.05]) + low * np.array([-0.035, -0.02, 0.0])
pigment = 1 - 0.02 * np.clip(band(W, 30, 90), -2, 2)[:, :, None] * np.array([0.3, 1.0, 1.1]) - 0.012 * np.clip(band(W, 4, 12), -2, 2)[:, :, None]
face = 1 + ((zones * pigment) - 1) * inside
face *= 1 - (0.30 * SPOTS)[:, :, None] * np.array([0.5, 1.0, 1.0])
face += (lip_colour - face) * (0.8 * LIPS)[:, :, None]
face *= 1 - (0.16 * BROW_SHADE)[:, :, None]
face *= 1 - (0.55 * LINER)[:, :, None]
FACE = encode(srgb8(face * 0.97), "RGB", jpeg=True)

# Brilho por região (canal G = aspereza): lábios úmidos, nariz e testa mais oleosos, pelos foscos.
tzone = np.exp(-(POS[:, :, 0] / 2.6) ** 2) * smooth((POS[:, :, 1] - N[LMK[33], 1]) / 2.0)
rough = 0.6 - 0.1 * tzone * inside[:, :, 0] - 0.28 * LIPS + 0.03 * LIPS * np.clip(creases, -2, 2) + 0.03 * np.clip(band(W, 40, 120), -2, 2)
GLOSS = encode(np.dstack([np.full((W, W), 255, np.uint8), np.round(255 * np.clip(rough, 0.05, 1)).astype(np.uint8), np.zeros((W, W), np.uint8)]), "RGB", jpeg=True)

# Olhos: a esclera do ICT tem planificação polar (o centro da textura é o polo da frente).
E = 1024
SCLERA_T, SCLERA_TT = (np.vstack([tris(a, b, of) for a, b in P_SCLERA]) for of in (faces, faces_t))
RHO = np.zeros(RAW)  # distância de cada vértice da esclera ao centro da textura
RHO[SCLERA_T.ravel()] = np.linalg.norm(VT[SCLERA_TT.ravel()] - 0.5, axis=1)
fits = []
for a in EYE_V:
    sclera = N[a:a + 770]
    v = sclera - sclera.mean(axis=0)
    axis = v[np.argmin(RHO[a:a + 770])]  # o polo: o vértice no centro da textura
    angle = np.arccos(np.clip(v @ axis / np.linalg.norm(v, axis=1) / np.linalg.norm(axis), -1, 1))
    fits.append(np.polyfit(angle[angle < 1], RHO[a:a + 770][angle < 1], 1)[0])
    print("olho: eixo", (axis / np.linalg.norm(axis)).round(2), "textura por radiano", fits[-1].round(4))
IRIS_RHO = float(np.mean(fits) * np.arcsin(0.48))  # íris humana: quase metade do raio do globo
polar = RHO / IRIS_RHO  # em raios de íris (1 = borda da íris); geometria e textura medem igual
yy, xx = np.mgrid[0:E, 0:E]
radius = np.hypot(xx + 0.5 - E / 2, yy + 0.5 - E / 2) / E / IRIS_RHO  # em raios de íris
white = np.tile(lin(238, 233, 228), (E, E, 1)) * (1 - 0.3 * smooth((radius - 1.8) / 2.5))[:, :, None]
white[:, :, 1:] *= (1 - 0.1 * smooth((radius - 1.6) / 2.0))[:, :, None]  # para a borda, mais rosado


def veins(d, k):
    for _ in range(46):
        angle, r = rng.uniform(0, 2 * np.pi), rng.uniform(2.6, 4.4)
        points = []
        for _ in range(int(rng.integers(14, 30))):
            points.append(((E / 2 + np.cos(angle) * r * IRIS_RHO * E) * k, (E / 2 + np.sin(angle) * r * IRIS_RHO * E) * k))
            angle += rng.normal(0, 0.05)
            r -= rng.uniform(0.04, 0.1)
        d.line(points, fill=int(rng.uniform(90, 230)), width=int(rng.integers(4, 9)))


big = Image.new("L", (2 * E, 2 * E), 0)
veins(ImageDraw.Draw(big), 2)
VEINS = np.asarray(big.resize((E, E), Image.LANCZOS).filter(ImageFilter.GaussianBlur(0.6)), float) / 255
VEINS *= smooth((radius - 1.25) / 0.8)
white += (lin(176, 60, 54) - white) * (0.8 * VEINS)[:, :, None]
limbus = smooth((1.12 - radius) / 0.16)
white += (lin(46, 40, 38) - white) * limbus[:, :, None]
EYEBALL = encode(srgb8(white), "RGB")

# Íris: uma película sobre a esclera, com a cor no material (trocável no app). A textura é quase
# branca (fibras, anel claro perto da pupila, borda escura) e a pupila é preta.
I = 512
yy, xx = np.mgrid[0:I, 0:I]
ir = np.hypot(xx + 0.5 - I / 2, yy + 0.5 - I / 2) / (I / 2) / 0.9  # 1 = borda da íris (a 90% da textura)
theta = np.arctan2(yy + 0.5 - I / 2, xx + 0.5 - I / 2)
ring = streaks(1024, 30, 300, 3)  # varia depressa no ângulo, devagar no raio
fibres = ring[np.clip((ir * 400).astype(int), 0, 1023), ((theta + np.pi) / (2 * np.pi) * 1023).astype(int)]
value = 0.7 + 0.24 * np.clip(fibres, -2, 2)
collar = np.exp(-((ir - 0.4) / 0.09) ** 2)
tint = value[:, :, None] * (1 + collar[:, :, None] * np.array([0.25, 0.12, -0.2]))
tint *= (1 - 0.72 * smooth((ir - 0.78) / 0.22))[:, :, None]
tint *= smooth((ir - 0.27) / 0.035)[:, :, None]  # pupila
IRIS_TEX = encode(np.dstack([srgb8(tint), np.round(255 * smooth((1.03 - ir) / 0.06)).astype(np.uint8)]), "RGBA")

# Cabelo e cílios.
strands = streaks(512, 25, 90, 4)
STRANDS = normal_map(strands)
lit = np.clip(0.8 + 0.12 * strands, 0.5, 1)
HAIR = encode(np.round(255 * np.dstack([lit, lit, lit, np.clip(0.78 + 0.16 * strands, 0.5, 1)])).astype(np.uint8), "RGBA")
big = Image.new("L", (2048, 512), 0)
pen = ImageDraw.Draw(big)
for i in range(64):
    x = (i + rng.random()) / 64 * 2048
    tip, lean = 512 * (0.55 + 0.45 * rng.random()), 70 * (rng.random() - 0.5)
    for wrap in (-2048, 0, 2048):
        pen.polygon([(x - 7 + wrap, 0), (x + 7 + wrap, 0), (x + lean + wrap, tip)], fill=255)
LASHES = encode(np.dstack([np.full((128, 512, 3), 255, np.uint8), np.asarray(big.resize((512, 128), Image.LANCZOS))]), "RGBA")
BROW_TEX = encode(np.dstack([np.full((W, W, 3), 255, np.uint8), np.round(255 * np.clip(BROWS * 0.9, 0, 1)).astype(np.uint8)]), "RGBA")
IMAGES = {"brows": (BROW_TEX, "png"), "pores": (PORES, "png"), "face": (FACE, "jpeg"), "gloss": (GLOSS, "jpeg"), "eyeball": (EYEBALL, "png"),
          "iris": (IRIS_TEX, "png"), "strands": (STRANDS, "png"), "hair": (HAIR, "png"), "lashes": (LASHES, "png")}
print("texturas, kB:", {k: len(v[0]) // 1000 for k, v in IMAGES.items()})

# ── Peças que nascem de outras: cada vértice novo herda formas e normais do vértice de origem ──


def grow(src, lift):
    """Copia os vértices `src`, afastados `lift` cm pela normal; devolve o mapa antigo → novo."""
    global N, NORMAL
    new = np.full(len(N), -1)
    new[src] = np.arange(len(N), len(N) + len(src))
    N = np.vstack([N, N[src] + NORMAL[src] * np.reshape(lift, (-1, 1))])
    NORMAL = np.vstack([NORMAL, NORMAL[src]])
    for n in NAMES:
        shapes[n] = np.vstack([shapes[n], shapes[n][src]])
        nshapes[n] = np.vstack([nshapes[n], nshapes[n][src]])
    return new


# Cabelo: uma casca sobre o couro cabeludo. Linha do cabelo: altura mínima (cm) em função da
# profundidade z, da nuca à testa; as orelhas ficam de fora.
HAIRLINE_Z, HAIRLINE_Y = [-10, -4, -2, 2.4, 4, 5.5, 7.5, 13], [-4, -4, 5.5, 5.5, 4.5, 8.5, 10.3, 11.5]
EAR_X, EAR_TOP, HAIR_CM = 9.6, 7.0, 1.0
SCALP = N[:SKIN_V]
above = (SCALP[:, 1] - np.interp(SCALP[:, 2], HAIRLINE_Z, HAIRLINE_Y)) * ((np.abs(SCALP[:, 0]) < EAR_X) | (SCALP[:, 1] > EAR_TOP))
SKIN_T, SKIN_TT = tris(0, P_HEAD[1]), tris(0, P_HEAD[1], faces_t)
haired = (above[SKIN_T] > 0).any(axis=1)
src = np.unique(SKIN_T[haired])
SHELLS = [(0.0, 1.0)]  # (cm a mais, fração do alfa): só a casca de baixo, fechada, que tapa o couro cabeludo
to_hair = [grow(src, 0.03 + (HAIR_CM + extra) * smooth(above[src] / 1.5)) for extra, _ in SHELLS]

# Mechas: fitas penteadas para trás por cima da casca, como nos jogos ("hair cards"). Cada fita nasce
# num ponto do couro cabeludo, segue a superfície na direção do penteado e se afasta dela até a ponta;
# a textura de fios, cortada pela transparência, faz de cada fita um punhado de fios. Cada vértice
# herda formas e normal do vértice de pele mais próximo: acompanha o formato da cabeça e pega a luz
# como a cabeça, sem parecer uma lâmina.
CARDS, CARD_STEPS, CARD_CM, CARD_WIDE = 1200, 4, 4.2, 0.58
scalp_tree = cKDTree(N[:SKIN_V])
comb = np.array([0.0, -0.45, -1.0])
card_src, card_pos, card_uv, card_alpha, CARD_T = [], [], [], [], []
for root in rng.choice(np.flatnonzero(above > 0.35), CARDS):
    at = N[root] + rng.normal(0, 0.25, 3)
    u0, wide, long = rng.random(), CARD_WIDE * rng.uniform(0.7, 1.3), CARD_CM * rng.uniform(0.6, 1.2)
    sway = rng.normal(0, 0.25)
    first = len(card_src)
    for k in range(CARD_STEPS + 1):
        i = int(scalp_tree.query(at)[1])
        n = NORMAL[i]
        at = at - ((at - N[i]) @ n) * n  # de volta ao plano da pele mais próxima
        flow = comb + sway * np.cross(n, comb)
        flow = flow - (flow @ n) * n
        flow /= np.linalg.norm(flow)
        across = np.cross(n, flow)
        t = k / CARD_STEPS
        centre = at + n * (0.1 + HAIR_CM * smooth(above[i] / 1.5) + 0.7 * t ** 1.5)  # sempre por cima da casca
        for e in (-1, 1):
            card_src.append(i)
            card_pos.append(centre + across * e * wide * (1 - 0.45 * t))
            card_uv.append([u0 + e * 0.035, t * long / 12])
            card_alpha.append(0.66 - 0.12 * t ** 2 if k else 0.5)
        if k:
            j = first + 2 * k
            CARD_T += [[j - 2, j, j - 1], [j - 1, j, j + 1]]  # de frente para fora
        at = at + flow * long / CARD_STEPS
card_first = len(N)
shapes[HORNS][RAW:] = 0  # o chifre sai de dentro do cabelo; a casca não sobe com ele
N = np.vstack([N, card_pos])
NORMAL = np.vstack([NORMAL, NORMAL[card_src]])
for n in NAMES:
    shapes[n] = np.vstack([shapes[n], shapes[n][card_src] * (n != HORNS)])
    nshapes[n] = np.vstack([nshapes[n], np.zeros((len(card_src), 3))])  # a luz do cabelo não precisa seguir a expressão
CARD_T = np.array(CARD_T) + card_first
# A franja: o material corta onde (alfa do vértice × alfa dos fios) < 0,5, então a borda sai em fios
# e não no serrilhado dos triângulos.
hair_alpha = np.clip(0.5 + 0.5 * above[src], 0, 1)

# Sobrancelhas: película sobre a pele, com os pelos na transparência e a cor no material (segue o cabelo).
FACE_T, FACE_TT = tris(*P_FACE), tris(*P_FACE, faces_t)
by_brow = near(N[:FACE_V], np.vstack([np.linspace(N[LMK[i]], N[LMK[i + 1]], 8) for i in (17, 18, 19, 20, 22, 23, 24, 25)])) < 1.4
browed = by_brow[FACE_T].all(axis=1)
to_brow = grow(np.unique(FACE_T[browed]), 0.012)

# Película da íris.
on_iris = (polar[SCLERA_T] < 1.25).any(axis=1)
src_iris = np.unique(SCLERA_T[on_iris])
to_iris = grow(src_iris, 0.004)

# Sombra da pálpebra sobre o olho: a peça de oclusão do ICT, preta, opaca na borda e sumindo para o meio.
SHADOW_T = tris(*P_SHADOW)
count = {}
for t in SHADOW_T:
    for i in range(3):
        key = tuple(sorted((int(weld[t[i]]), int(weld[t[i - 1]]))))
        count[key] = count.get(key, 0) + 1
rim = np.unique([k for k, c in count.items() if c == 1])
shadow_v = np.unique(SHADOW_T)
depth = near(N[shadow_v], N[:RAW][np.isin(weld, rim)])
shadow_alpha = 0.48 * (1 - smooth(depth / (0.55 * depth.max())))

# Cílios: as 6 tiras de cada olho, com a textura de fios atravessada da raiz à ponta.
UV = np.vstack([VT, card_uv])  # as mechas trazem as próprias coordenadas, uma por vértice
CARD_TT = CARD_T - card_first + len(VT)
for (a, b), eye in zip(P_LASHES, (N[21451:22221].mean(axis=0), N[23021:23791].mean(axis=0))):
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

# Cores finais, já com os vértices novos.
RGB = np.ones((len(N), 3))
RGB[:RAW] = COL
RGBA = np.ones((len(N), 4))
for to, (_, keep) in zip(to_hair, SHELLS):
    RGBA[to[src], 3] = hair_alpha * keep
RGBA[card_first:card_first + len(card_alpha), 3] = card_alpha
BLACK = np.zeros((len(N), 4))
BLACK[shadow_v, 3] = shadow_alpha

# ── Materiais ──
TEX = {k: i for i, k in enumerate(IMAGES)}
# Brilho aveludado nas bordas do rosto, que a pele tem e o plástico não.
SHEEN = {"KHR_materials_sheen": {"sheenColorFactor": [0.32, 0.16, 0.12], "sheenRoughnessFactor": 0.5}}
WET = {"KHR_materials_clearcoat": {"clearcoatFactor": 1.0, "clearcoatRoughnessFactor": 0.03}}


def tiled(name, times, **kw):
    return {"index": TEX[name], "extensions": {"KHR_texture_transform": {"scale": [times, times]}}, **kw}


# A película da íris usa as coordenadas da esclera, ampliadas para a íris encher a textura.
zoom = 0.45 / IRIS_RHO
iris_map = {"index": len(IMAGES), "extensions": {"KHR_texture_transform": {"scale": [zoom, zoom], "offset": [0.5 - 0.5 * zoom, 0.5 - 0.5 * zoom]}}}
PARTS = [
    dict(name="pele", T=tris(*P_FACE), TT=tris(*P_FACE, faces_t), col=RGB, base=SKIN.tolist(), rough=1.0,
         colour={"index": TEX["face"]}, gloss={"index": TEX["gloss"]}, normal=tiled("pores", 9, scale=0.2), ext=SHEEN),
    dict(name="rm_pele", T=tris(P_HEAD[0], P_SOCKETS[1]), TT=tris(P_HEAD[0], P_SOCKETS[1], faces_t), col=RGB, base=SKIN.tolist(),
         rough=0.6, normal=tiled("pores", 9, scale=0.2), ext=SHEEN),
    dict(name="boca", T=tris(*P_MOUTH), col=RGB, rough=0.3, ext={"KHR_materials_clearcoat": {"clearcoatFactor": 0.7, "clearcoatRoughnessFactor": 0.12}}),
    dict(name="olhos", T=SCLERA_T, TT=SCLERA_TT, col=RGB, rough=0.3, colour={"index": TEX["eyeball"]}, ext=WET),
    dict(name="rm_cabelo", T=np.vstack([to_hair[0][SKIN_T[haired]], CARD_T]), TT=np.vstack([SKIN_TT[haired], CARD_TT]), col=RGBA,
         base=lin(52, 33, 22).tolist(), rough=0.75,
         colour=tiled("hair", 3), normal=tiled("strands", 3, scale=1.0), mode="MASK"),
    # As peças translúcidas são desenhadas nesta ordem: íris, sombra por cima, cílios por último.
    dict(name="rm_sobrancelha", T=to_brow[FACE_T[browed]], TT=FACE_TT[browed], col=RGB, base=lin(52, 33, 22).tolist(), rough=0.7,
         colour={"index": len(IMAGES) + 2}, mode="BLEND"),
    dict(name="rm_iris", T=to_iris[SCLERA_T[on_iris]], TT=SCLERA_TT[on_iris], col=RGB, base=IRIS.tolist(), rough=0.3,
         colour=iris_map, ext=WET, mode="BLEND"),
    dict(name="rm_sombra", T=SHADOW_T, col=BLACK, rough=1.0, mode="BLEND"),
    dict(name="rm_cilios", T=np.vstack([tris(a, b) for a, b in P_LASHES]), TT=np.vstack([tris(a, b, faces_t) for a, b in P_LASHES]),
         col=RGB, base=[0.012, 0.009, 0.007], rough=0.6, colour={"index": len(IMAGES) + 1}, mode="BLEND", both=True),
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


def delta(d, kind, steps):
    """Deslocamento de um morph como inteiros normalizados (KHR_mesh_quantization), só onde não é zero."""
    q = np.round(np.clip(d, -1, 1) * steps).astype(kind)
    moved = np.flatnonzero(np.abs(q).max(axis=1) > 0)
    acc = {"componentType": 5122 if kind is np.int16 else 5120, "normalized": True, "count": len(q), "type": "VEC3"}
    if len(moved):
        wide = len(q) > 65535
        acc["sparse"] = {
            "count": len(moved),
            "indices": {"bufferView": view(moved.astype(np.uint32 if wide else np.uint16)), "componentType": 5125 if wide else 5123},
            "values": {"bufferView": view(q[moved])},
        }
    if kind is np.int16:
        acc["min"], acc["max"] = (q.min(axis=0) / steps).tolist(), (q.max(axis=0) / steps).tolist()
    return accessor(**acc)


for p in PARTS:
    T = p["T"]
    assert T.min() >= 0, p["name"]
    if "TT" in p:  # um vértice por par (posição, coordenada de textura): as emendas repetem a posição
        key, inv = np.unique(T.astype(np.int64) * len(UV) + p["TT"], return_inverse=True)
        used = key // len(UV)
    else:
        used, inv = np.unique(T, return_inverse=True)
    order = inv.reshape(T.shape).astype(np.uint16 if len(used) < 65536 else np.uint32)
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
    # Posição: passo de 30 µm (16 bits). Normal: passo de 1/127 (8 bits), só onde vira mais de 2 graus.
    targets = [{"POSITION": delta(shapes[n][used] * CM, np.int16, 32767),
                "NORMAL": delta(np.where(np.abs(nshapes[n][used]).max(axis=1, keepdims=True) > 0.035, nshapes[n][used], 0), np.int8, 127)} for n in NAMES]
    pbr = {"baseColorFactor": p.get("base", [1.0, 1.0, 1.0]) + [1.0], "metallicFactor": 0, "roughnessFactor": p["rough"]}
    if "colour" in p:
        pbr["baseColorTexture"] = p["colour"]
    if "gloss" in p:
        pbr["metallicRoughnessTexture"] = p["gloss"]
    materials.append({
        "name": p["name"], "pbrMetallicRoughness": pbr,
        **({"normalTexture": p["normal"]} if "normal" in p else {}),
        **({"extensions": p["ext"]} if "ext" in p else {}),
        **({"alphaMode": p["mode"]} if "mode" in p else {}),
        **({"alphaCutoff": 0.5} if p.get("mode") == "MASK" else {}),
        **({"doubleSided": True} if p.get("both") else {}),
    })
    prims.append({
        "attributes": attrs, "targets": targets, "material": len(materials) - 1,
        "indices": accessor(bufferView=view(order, 34963), componentType=5123 if order.dtype == np.uint16 else 5125, count=order.size, type="SCALAR"),
    })

images = [{"bufferView": view(data), "mimeType": f"image/{kind}"} for data, kind in IMAGES.values()]
blob = b"".join(chunks)
gltf = {
    "asset": {"version": "2.0", "generator": "Gerador3D build-model-head.py",
              "copyright": "Geometria e expressões: ICT-FaceKit, USC Institute for Creative Technologies, licença MIT"},
    "extensionsUsed": ["KHR_mesh_quantization", "KHR_texture_transform", "KHR_materials_sheen", "KHR_materials_clearcoat"],
    "extensionsRequired": ["KHR_mesh_quantization"],
    # Enquadramento: é um busto, então o app o mostra um pouco menor e mais baixo (cabe o cabelo).
    "scene": 0, "scenes": [{"nodes": [0], "extras": {"fit": 1.25, "lift": -0.13}}],
    "nodes": [{"mesh": 0, "name": "RostoModelo"}],
    "meshes": [{"name": "RostoModelo", "primitives": prims, "weights": [0.0] * len(NAMES), "extras": {"targetNames": NAMES}}],
    "materials": materials, "images": images,
    # 0: repete (ladrilhos e rosto); 1: não repete (película da íris e cílios: a borda transparente não pode emendar na oposta).
    "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497},
                 {"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
    "textures": [{"source": i, "sampler": 0} for i in range(len(images))] + [{"source": TEX[k], "sampler": 1} for k in ("iris", "lashes", "brows")],
    "accessors": accessors, "bufferViews": views, "buffers": [{"byteLength": len(blob)}],
}
js = json.dumps(gltf, separators=(",", ":")).encode()
js += b" " * (-len(js) % 4)
OUT.parent.mkdir(parents=True, exist_ok=True)
with open(OUT, "wb") as f:
    f.write(struct.pack("<4sII", b"glTF", 2, 12 + 8 + len(js) + 8 + len(blob)))
    f.write(struct.pack("<I4s", len(js), b"JSON") + js)
    f.write(struct.pack("<I4s", len(blob), b"BIN\0") + blob)
assert np.isfinite(N).all() and np.isfinite(RGB).all() and np.isfinite(NORMAL).all() and np.isfinite(face).all()
print(OUT, f"{OUT.stat().st_size / 1e6:.1f} MB", len(NAMES), "formas", [(p["name"], len(np.unique(p["T"]))) for p in PARTS])
