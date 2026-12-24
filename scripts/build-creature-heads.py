"""Cabeças de criatura feitas do zero (não achei lobo nem dragão de licença livre que se possa
redistribuir): campo de distância + marching cubes, como a ave de teste. Olham para +Z, Y para
cima, em metros. Cada uma sai com o que o rig de focinho procura (vinco da boca esculpido e
globos oculares dentro da órbita) e com a receita pronta (`<nome>.rig.json`: pontos do rosto e
espécie), para o Studio e o /obs montarem boca, dentes, língua e pálpebras sem clique nenhum.

Uso: python scripts/build-creature-heads.py <pasta de saída>   (numpy, scipy, scikit-image, trimesh)
"""
import io
import json
import struct
import sys
import numpy as np
from scipy.ndimage import map_coordinates
from PIL import Image
from skimage import measure
import trimesh

OUT = sys.argv[1]
H = 0.0025
LO = np.array([-0.2, -0.24, -0.26])
xs, ys, zs = (np.arange(lo, hi + H, H) for lo, hi in zip(LO, (0.2, 0.26, 0.34)))
X, Y, Z = np.meshgrid(xs, ys, zs, indexing='ij')
rng = np.random.default_rng(7)


def ell(c, r):
    q = np.sqrt(((X - c[0]) / r[0]) ** 2 + ((Y - c[1]) / r[1]) ** 2 + ((Z - c[2]) / r[2]) ** 2)
    return (q - 1) * min(r)


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def both(f):
    """A mesma peça dos dois lados da cabeça."""
    return np.minimum(f(1), f(-1))


def chain(points, radii, n=28):
    """Tubo que afina: esferas ao longo de uma linha quebrada (chifres, espinhos)."""
    points, radii = np.array(points, float), np.array(radii, float)
    at = np.linspace(0, len(points) - 1, n)
    out = np.full(X.shape, np.inf)
    for a in at:
        i = min(int(a), len(points) - 2)
        c = points[i] + (points[i + 1] - points[i]) * (a - i)
        r = radii[i] + (radii[i + 1] - radii[i]) * (a - i)
        out = np.minimum(out, np.sqrt((X - c[0]) ** 2 + (Y - c[1]) ** 2 + (Z - c[2]) ** 2) - r)
    return out


def snout(z0, length, cy, rx, ry, power=2.0):
    """Focinho: seção que afina de z0 até a ponta. cy, rx, ry são funções de t (0 na base, 1 na ponta)."""
    t = np.clip((Z - z0) / length, 0, 1)
    a, b = rx(t), ry(t)
    q = (np.abs(X / a) ** power + np.abs((Y - cy(t)) / b) ** power) ** (1 / power)
    tube = (q - 1) * np.minimum(a, b)
    tube = np.maximum(tube, z0 - 0.05 - Z)
    tip = ell((0, cy(1.0), z0 + length - 0.012), (rx(1.0), ry(1.0), 0.02))
    return np.minimum(np.maximum(tube, Z - (z0 + length - 0.012)), tip)


def seam(head, z0, length, cy, ry, corner, drop=0.35):
    """Vinco da boca, da ponta do focinho até o canto. Devolve a cabeça e a altura do vinco em z."""
    line = lambda z: cy(np.clip((z - z0) / length, 0, 1)) - drop * ry(np.clip((z - z0) / length, 0, 1))
    groove = np.maximum(np.abs(Y - line(Z)) - 0.002, -(head + 0.006))
    return np.maximum(head, -np.maximum(groove, corner - Z)), line


def sample(field, v):
    return map_coordinates(field, ((v - LO) / H).T, order=1, mode='nearest')


LOOKS = {}


def eyes(head, centres, r):
    k = np.arange(600) + 0.5
    up, turn = np.arccos(1 - 2 * k / 600), np.pi * (1 + 5 ** 0.5) * k
    dirs = np.stack([np.cos(turn) * np.sin(up), np.sin(turn) * np.sin(up), np.cos(up)], axis=1)
    for c in centres:
        # Para onde o olho olha: o meio da abertura da órbita (onde a cova sai da cabeça).
        out = np.clip(sample(head, c + 1.1 * r * dirs), 0, None)
        assert out.sum() > 0, 'olho enterrado: a órbita não abre para fora'
        LOOKS[tuple(c)] = (dirs * out[:, None]).sum(axis=0) / np.linalg.norm((dirs * out[:, None]).sum(axis=0))
        head = np.maximum(head, -ell(c, (r * 1.2,) * 3))
        head = np.minimum(head, ell(c, (r,) * 3))
    return head


def gaze(c):
    return LOOKS[tuple(c)]


def paint_eyes(col, v, centres, r, iris, slit, size=1.0):
    for c in centres:
        d = v - c
        dist = np.linalg.norm(d, axis=1)
        eye = dist < r * 1.09
        look = gaze(c)
        side = np.cross([0, 1, 0], look)
        ang = np.arccos(np.clip((d @ look) / np.maximum(dist, 1e-9), -1, 1)) / size   # size < 1: íris menor, sobra contorno escuro
        across = np.abs(d @ side) / r
        col[eye] = [0.16, 0.12, 0.1]                      # bicho mostra pouco branco do olho
        # Íris: fibras em raio, mais clara perto da pupila, anel escuro na borda (limbo).
        up = np.cross(look, side)
        around = np.arctan2(d @ up, d @ side)
        fibres = 1 + 0.16 * np.sin(around * 29 + 3 * np.sin(around * 7)) + 0.08 * np.sin(around * 61)
        ring = np.clip(ang / 0.62, 0, 1)
        shade = (1.25 - 0.55 * ring ** 2) * fibres * (1 - 0.7 * np.clip((ring - 0.82) / 0.18, 0, 1))
        on = eye & (ang < 0.62)
        col[on] = np.array(iris) * shade[on, None]
        pupil = (ang < 0.5) & (across < 0.08) if slit else ang < 0.26
        col[eye & pupil] = [0.02, 0.02, 0.02]
        # Brilho pintado (o material é fosco como o pelo): um ponto claro acima e para fora da pupila.
        glint = look + 0.3 * up + 0.22 * np.sign(c[0]) * side * np.sign(side[0] or 1)
        glint /= np.linalg.norm(glint)
        spark = np.arccos(np.clip((d @ glint) / np.maximum(dist, 1e-9), -1, 1))
        col[eye & (spark < 0.11)] = [1.0, 1.0, 1.0]
        col[(dist >= r * 1.09) & (dist < r * 1.6)] *= (0.35 + 0.65 * np.clip((dist[(dist >= r * 1.09) & (dist < r * 1.6)] / r - 1.09) / 0.5, 0, 1))[:, None]  # borda da órbita
    return col


def lobo():
    z0, length = 0.045, 0.135
    # O dorso do focinho desce da testa até a trufa: a seção afina e o meio dela baixa.
    cy, rx, ry = (lambda t: -0.024 - 0.02 * t), (lambda t: 0.043 * (1 - 0.4 * t)), (lambda t: 0.048 * (1 - 0.42 * t))
    head = smin(ell((0, 0, -0.005), (0.072, 0.064, 0.088)), ell((0, -0.14, -0.07), (0.095, 0.15, 0.1)), 0.05)
    head = smin(head, both(lambda s: ell((s * 0.062, -0.04, -0.02), (0.045, 0.06, 0.06))), 0.035)   # juba da bochecha
    tufts = both(lambda s: np.minimum.reduce([
        chain([(s * 0.08, -0.03, -0.02), (s * 0.118, -0.07, -0.05)], [0.032, 0.005], 14),
        chain([(s * 0.075, -0.06, -0.01), (s * 0.105, -0.115, -0.035)], [0.032, 0.005], 14),
        chain([(s * 0.05, -0.085, 0.0), (s * 0.07, -0.145, -0.015)], [0.032, 0.005], 14),
    ]))
    head = smin(head, tufts, 0.03)                                                               # tufos da bochecha
    head = smin(head, snout(z0, length, cy, rx, ry), 0.03)
    head = smin(head, both(lambda s: ell((s * 0.034, 0.036, 0.055), (0.028, 0.012, 0.03))), 0.02)   # arcada
    nose = ell((0, -0.03, 0.176), (0.016, 0.013, 0.012))
    head = smin(head, nose, 0.006)

    def ear(s, grow=1.0, fwd=0.0):
        """Cone achatado, inclinado para fora e para trás; o de dentro cava a concha."""
        h = np.clip((Y - 0.04) / (0.115 * grow), 0, 1)
        xc, zc = s * (0.047 + 0.03 * h), -0.035 - 0.02 * h + fwd
        taper = (1 - h) ** 0.75 + 0.02
        q = np.sqrt(((X - xc) / (0.034 * grow * taper)) ** 2 + ((Z - zc) / (0.017 * grow * taper)) ** 2)
        return np.maximum.reduce([(q - 1) * 0.017 * grow * taper, 0.04 - Y, Y - 0.04 - 0.115 * grow])
    outer = both(ear)
    inner = both(lambda s: ear(s, 0.78, 0.013))
    head = np.maximum(smin(head, outer, 0.012), -inner)
    # Pelo: sulcos finos que escorrem para baixo e para trás (ondulam, não são retos), mais rasos no focinho.
    flow = Y * 0.35 + Z * 0.2
    fur = np.sin(X * 620 + 5 * np.sin(flow * 190) + 3 * np.sin(Y * 37)) * np.sin(Z * 560 + 5 * np.sin(flow * 170 + 1) + 3 * np.sin(Y * 43))
    head = head - 0.0005 * fur * np.clip((0.14 - Z) / 0.1, 0.2, 1)                # os fios finos vêm do mapa de normais

    head, line = seam(head, z0, length, cy, ry, 0.06, drop=0.3)
    centres = [np.array([s * 0.036, 0.012, 0.059]) for s in (1, -1)]
    head = eyes(head, centres, 0.0115)

    def colour(v):
        col = np.tile([0.2, 0.185, 0.17], (len(v), 1))
        pale = np.clip((line(v[:, 2]) + 0.012 - v[:, 1]) / 0.03, 0, 1) * np.clip((v[:, 2] + 0.06) / 0.08, 0, 1)
        pale = np.maximum(pale, np.clip(1 - np.hypot(np.abs(v[:, 0]) - 0.036, v[:, 1] - 0.045) / 0.02, 0, 1) * (v[:, 2] > 0.03))
        col += (np.array([0.62, 0.59, 0.53]) - col) * pale[:, None]                 # focinho, queixo e sobrancelha claros
        dark = np.clip((v[:, 1] - 0.04) / 0.05, 0, 1) * np.clip((0.07 - v[:, 2]) / 0.05, 0, 1)
        dark = np.maximum(dark, np.clip(1 - np.abs(v[:, 0]) / 0.016, 0, 1) * np.clip((v[:, 1] + 0.03) / 0.02, 0, 1) * (v[:, 2] > 0.03) * 0.7)
        dark = np.maximum(dark, np.clip((-0.02 - v[:, 2]) / 0.06, 0, 1) * np.clip((v[:, 1] + 0.12) / 0.1, 0, 1) * 0.8)
        col *= 1 - 0.5 * dark[:, None]                                             # dorso, orelhas e risca do focinho escuros
        col += (np.array([0.62, 0.45, 0.42]) - col) * np.clip(1.5 - sample(inner, v) / 0.003, 0, 1)[:, None]    # dentro da orelha
        col += (np.array([0.05, 0.045, 0.045]) - col) * np.clip(1.5 - sample(nose, v) / 0.002, 0, 1)[:, None]   # trufa
        streak = np.sin(v[:, 0] * 900 + 7 * np.sin(v[:, 2] * 140)) * np.sin(v[:, 1] * 700 + 5 * np.sin(v[:, 0] * 160))
        col *= (1 + 0.07 * streak + 0.05 * rng.standard_normal(len(v)))[:, None]   # pelo
        return paint_eyes(col, v, centres, 0.0115, [0.85, 0.58, 0.12], slit=False, size=0.7)

    corner = [0.043, float(line(0.06)), 0.06]
    return head, colour, dict(preset='canine', eyes=centres, corner=corner, tip=[0.176, float(line(0.176))], rough=0.85, eye_r=0.0115, detail=('fur', 0.05, 1.0))


def dragao():
    z0, length = 0.05, 0.21
    cy = lambda t: -0.03 - 0.006 * t
    rx = lambda t: 0.052 * (1 - 0.42 * t) + 0.009 * np.exp(-((t - 0.9) / 0.13) ** 2)
    ry = lambda t: 0.04 * (1 - 0.35 * t)
    head = smin(ell((0, 0, 0), (0.085, 0.07, 0.1)), ell((0, -0.12, -0.09), (0.075, 0.15, 0.09)), 0.05)
    head = smin(head, snout(z0, length, cy, rx, ry, power=2.8), 0.028)
    head = smin(head, both(lambda s: ell((s * 0.05, -0.04, 0.02), (0.03, 0.036, 0.05))), 0.02)       # músculo da mandíbula
    head = smin(head, both(lambda s: ell((s * 0.044, 0.04, 0.058), (0.032, 0.014, 0.042))), 0.016)   # arcada pesada
    head = smin(head, both(lambda s: ell((s * 0.019, -0.012, 0.243), (0.011, 0.009, 0.013))), 0.008)  # narinas
    head = np.maximum(head, -both(lambda s: ell((s * 0.024, -0.008, 0.252), (0.004, 0.004, 0.006))))
    lattice = np.sin(X * 520) * np.sin(Y * 520) * np.sin(Z * 520)
    head = head - 0.0004 * lattice                                                 # couro irregular; as escamas vêm do mapa de normais
    horns = both(lambda s: chain([(s * 0.042, 0.05, -0.03), (s * 0.06, 0.105, -0.1), (s * 0.068, 0.15, -0.17), (s * 0.06, 0.2, -0.22)],
                                 [0.021, 0.016, 0.01, 0.003]))
    spikes = both(lambda s: np.minimum.reduce([
        chain([(s * 0.05, 0.045, 0.04), (s * 0.066, 0.07, -0.03)], [0.011, 0.003], 12),             # ponta da arcada
        chain([(s * 0.07, -0.02, -0.01), (s * 0.115, -0.005, -0.085)], [0.015, 0.003], 14),          # espinhos da bochecha
        chain([(s * 0.066, -0.05, -0.005), (s * 0.1, -0.055, -0.07)], [0.013, 0.003], 14),
        chain([(s * 0.02, -0.07, 0.1), (s * 0.024, -0.095, 0.07)], [0.007, 0.002], 8),               # barbela do queixo
    ]))
    crest = np.minimum.reduce([ell((0, 0.066 - 0.4 * max(0.0, z) + 0.004, z), (0.005, 0.014, 0.011)) for z in np.arange(-0.07, 0.05, 0.024)])
    hard = np.minimum(np.minimum(horns, spikes), crest)
    head = smin(head, hard, 0.008)

    head, line = seam(head, z0, length, cy, ry, 0.06)
    centres = [np.array([s * 0.047, 0.012, 0.068]) for s in (1, -1)]
    head = eyes(head, centres, 0.013)

    def colour(v):
        col = np.tile([0.5, 0.1, 0.07], (len(v), 1))
        belly = np.clip((line(v[:, 2]) - 0.004 - v[:, 1]) / 0.03, 0, 1) * np.clip((0.06 - np.abs(v[:, 0])) / 0.025, 0, 1)
        col += (np.array([0.78, 0.6, 0.38]) - col) * belly[:, None]               # queixo e garganta claros
        col *= (0.78 + 0.3 * np.clip(sample(lattice, v), -1, 1))[:, None]         # vão entre as escamas mais escuro
        bone = np.clip(1 - sample(hard, v) / 0.004, 0, 1)
        tipward = np.clip((v[:, 1] - 0.05) / 0.15, 0, 1)[:, None]
        col += ((np.array([0.3, 0.24, 0.2]) + np.array([0.55, 0.52, 0.45]) * tipward) - col) * bone[:, None]  # chifre de osso
        col *= (1 + 0.04 * rng.standard_normal(len(v)))[:, None]
        return paint_eyes(col, v, centres, 0.013, [0.95, 0.7, 0.1], slit=True)

    corner = [0.046, float(line(0.06)), 0.06]
    return head, colour, dict(preset='reptile', eyes=centres, corner=corner, tip=[0.258, float(line(0.258))], rough=0.5, eye_r=0.013, detail=('scales', 0.055, 1.2))


def onca():
    # Focinho de gato: curto e bem mais estreito que a bochecha; a boca é pequena e fica embaixo,
    # sob as almofadas do bigode (larga e no meio da altura, lembrava um réptil).
    z0, length = 0.05, 0.075
    cy, rx, ry = (lambda t: -0.032 + 0.0 * t), (lambda t: 0.028 * (1 - 0.25 * t)), (lambda t: 0.03 * (1 - 0.2 * t))
    head = smin(ell((0, 0, 0), (0.082, 0.072, 0.085)), ell((0, -0.13, -0.07), (0.085, 0.15, 0.095)), 0.05)
    head = smin(head, both(lambda s: ell((s * 0.058, -0.025, 0.005), (0.042, 0.045, 0.05))), 0.03)   # bochecha larga
    head = smin(head, snout(z0, length, cy, rx, ry), 0.03)
    head = smin(head, both(lambda s: ell((s * 0.016, -0.035, 0.1), (0.021, 0.017, 0.021))), 0.006)  # almofadas do bigode
    pads = both(lambda s: ell((s * 0.017, -0.036, 0.1), (0.02, 0.015, 0.02)))
    head = smin(head, ell((0, -0.012, 0.085), (0.014, 0.014, 0.035)), 0.012)                          # dorso largo do nariz
    head = smin(head, ell((0, -0.062, 0.088), (0.022, 0.014, 0.022)), 0.01)                         # queixo
    head = smin(head, both(lambda s: ell((s * 0.036, 0.034, 0.06), (0.022, 0.008, 0.022))), 0.025)   # arcada
    nose = ell((0, -0.022, 0.116), (0.012, 0.008, 0.008))
    head = smin(head, nose, 0.005)
    outer = both(lambda s: ell((s * 0.068, 0.058, -0.025), (0.025, 0.027, 0.012)))
    inner = both(lambda s: ell((s * 0.068, 0.058, -0.014), (0.018, 0.02, 0.009)))
    head = np.maximum(smin(head, outer, 0.012), -inner)                                             # orelha redonda
    flow = Y * 0.35 + Z * 0.2
    fur = np.sin(X * 620 + 5 * np.sin(flow * 190)) * np.sin(Z * 560 + 5 * np.sin(flow * 170 + 1))
    head = head - 0.0006 * fur

    head, line = seam(head, z0, length, cy, ry, 0.064, drop=0.55)
    centres = [np.array([s * 0.04, 0.012, 0.06]) for s in (1, -1)]
    head = eyes(head, centres, 0.013)

    def colour(v):
        col = np.tile([0.5, 0.3, 0.08], (len(v), 1))
        pale = np.clip((line(v[:, 2]) + 0.014 - v[:, 1]) / 0.03, 0, 1) * np.clip((v[:, 2] + 0.02) / 0.06, 0, 1)
        pale = np.maximum(pale, np.clip(1.6 - sample(pads, v) / 0.004, 0, 1))
        col += (np.array([0.75, 0.7, 0.6]) - col) * pale[:, None]                  # focinho, queixo e garganta claros
        # Rosetas: manchas escuras irregulares, menores no rosto.
        q = v * 190 + 1.5 * np.sin(v[:, [1, 2, 0]] * 60)
        spots = np.sin(q[:, 0]) * np.sin(q[:, 1]) * np.sin(q[:, 2])
        col *= (1 - 0.88 * np.clip((np.abs(spots) - 0.42) / 0.1, 0, 1) * (1 - 0.7 * pale))[:, None]
        col += (np.array([0.5, 0.3, 0.28]) - col) * np.clip(1.5 - sample(inner, v) / 0.003, 0, 1)[:, None]
        col += (np.array([0.16, 0.06, 0.06]) - col) * np.clip(1.5 - sample(nose, v) / 0.002, 0, 1)[:, None]
        col *= (1 + 0.05 * rng.standard_normal(len(v)))[:, None]
        return paint_eyes(col, v, centres, 0.013, [0.75, 0.7, 0.2], slit=True, size=0.8)

    corner = [0.026, float(line(0.064)), 0.064]
    return head, colour, dict(preset='feline', eyes=centres, corner=corner, tip=[0.113, float(line(0.113))], rough=0.8, eye_r=0.013, detail=('fur', 0.04, 0.7))


def ave():
    """Ave de rapina (a mesma forma da ave de teste, scripts/build-test-bird.py)."""
    z0, length = 0.05, 0.2
    cy, rx, ry = (lambda t: -0.012 - 0.035 * t ** 2.2), (lambda t: 0.045 * (1 - t) ** 0.75 + 0.002), (lambda t: 0.04 * (1 - t) ** 0.7 + 0.002)
    head = smin(smin(ell((0, 0, 0), (0.085, 0.09, 0.105)), ell((0, -0.14, -0.04), (0.07, 0.14, 0.075)), 0.05), ell((0, -0.2, -0.04), (0.085, 0.07, 0.085)), 0.06)
    head = smin(head, both(lambda s: ell((s * 0.055, 0.05, 0.055), (0.035, 0.014, 0.04))), 0.02)     # arcada da águia
    feathers = np.sin(X * 380) * np.sin(Y * 300 + 2 * np.sin(X * 380)) * np.sin(Z * 380)
    head = head - 0.0007 * feathers
    beak = snout(z0, length, cy, rx, ry)
    head = smin(head, beak, 0.015)
    head, line = seam(head, z0, length, cy, ry, 0.035, drop=0.3)
    centres = [np.array([s * 0.062, 0.02, 0.052]) for s in (1, -1)]
    head = eyes(head, centres, 0.017)

    def colour(v):
        col = np.tile([0.85, 0.84, 0.8], (len(v), 1))
        col += (np.array([0.1, 0.07, 0.05]) - col) * np.clip((-0.11 - v[:, 1]) / 0.05, 0, 1)[:, None]   # corpo escuro
        col *= (0.9 + 0.12 * np.clip(sample(feathers, v), -1, 1))[:, None]
        horn = np.clip(1.5 - sample(beak, v) / 0.002, 0, 1) * np.clip((v[:, 2] - z0 - 0.01) / 0.015, 0, 1)
        t = np.clip((v[:, 2] - z0) / length, 0, 1)[:, None]
        col += (np.array([0.9, 0.62, 0.08]) * (1 - 0.5 * t ** 3) - col) * horn[:, None]                 # bico
        col *= (1 + 0.04 * rng.standard_normal(len(v)))[:, None]
        return paint_eyes(col, v, centres, 0.017, [0.9, 0.65, 0.08], slit=False, size=0.85)

    corner = [0.047, float(line(0.035)), 0.035]
    return head, colour, dict(preset='bird', eyes=centres, corner=corner, tip=[0.236, float(line(0.236))], rough=0.7, eye_r=0.017, detail=('feathers', 0.034, 0.6),
                               bare=lambda v: (sample(beak, v) < 0.002) & (v[:, 2] > z0 + 0.012))


def detail_normals(kind, n=512):
    """Mapa de normais que se repete: 'fur' (fios), 'scales' (escamas sobrepostas) ou 'feathers' (penas)."""
    fy, fx = np.meshgrid(np.fft.fftfreq(n), np.fft.fftfreq(n), indexing='ij')
    if kind == 'fur':
        blur = lambda sx, sy: np.real(np.fft.ifft2(np.fft.fft2(rng.standard_normal((n, n))) * np.exp(-2 * np.pi ** 2 * ((sx * fx) ** 2 + (sy * fy) ** 2))))
        h = blur(1.1, 16)
        h = h / h.std() + 0.5 * (lambda q: q / q.std())(blur(0.7, 6))
        h *= 0.5
    else:
        rows, cols = (8, 6) if kind == 'scales' else (6, 5)
        yy, xx = np.meshgrid(np.arange(n) / n, np.arange(n) / n, indexing='ij')
        h = np.zeros((n, n))
        for j in range(rows):
            for i in range(cols):
                dx = ((xx - (i + 0.5 * (j % 2)) / cols + 0.5) % 1 - 0.5) * cols
                dy = ((yy - j / rows + 0.5) % 1 - 0.5) * rows
                inside = np.clip(1 - (dx / 0.62) ** 2 - (dy / 0.85) ** 2, 0, 1) ** 0.6
                bump = inside * (0.75 + 0.45 * dy)                              # mais alta embaixo: cobre a de baixo
                if kind == 'feathers':
                    bump += inside * (0.3 * np.exp(-(dx / 0.05) ** 2) + 0.04 * np.sin(38 * (dy + np.abs(dx))))  # raque e barbas
                h = np.maximum(h, bump)
        h *= 3.0
    gx, gy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * n / 64, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * n / 64
    normal = np.stack([-gx, gy, np.ones_like(h)], axis=2)
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    return (normal * 127.5 + 127.5).astype(np.uint8)


def write(name, head, colour, info):
    v, f, _, _ = measure.marching_cubes(head, 0, spacing=(H, H, H))
    v += LO
    mesh = trimesh.Trimesh(vertices=v, faces=f, process=False)
    parts = mesh.split(only_watertight=False)
    mesh = max(parts, key=lambda m: len(m.vertices))                               # sem lascas soltas
    # Malha mais fina só no globo: íris e pupila são cor por vértice e sairiam quadradas.
    v, f = np.asarray(mesh.vertices), np.asarray(mesh.faces)
    for _ in range(3):
        mid = v[f].mean(axis=1)
        # Só a calota que aparece (em volta de para onde o olho olha): o resto do globo fica dentro da órbita.
        on_eye = np.any([(np.linalg.norm(mid - c, axis=1) < info['eye_r'] * 1.02) & ((mid - c) @ gaze(c) > 0.6 * info['eye_r'])
                         for c in info['eyes']], axis=0)
        v, f = trimesh.remesh.subdivide(v, f, face_index=np.where(on_eye)[0])
    mesh = trimesh.Trimesh(vertices=v, faces=f, process=False)
    v = np.asarray(mesh.vertices)
    rgba = (np.concatenate([np.clip(colour(v), 0, 1), np.ones((len(v), 1))], axis=1) * 255).astype(np.uint8)
    nrm = np.asarray(mesh.vertex_normals, dtype=np.float32)
    assert np.isfinite(v).all() and mesh.volume > 0, 'malha com NaN ou virada para dentro'

    # Relevo fino (fios, escamas, penas) por mapa de normais que se repete. A malha não tem UV, então
    # cada face é projetada pelo eixo para onde mais aponta (caixa); os vértices na divisa entre duas
    # projeções são duplicados, com a mesma posição e a mesma normal, e não aparece emenda de luz.
    kind, tile, strength = info['detail']
    f = np.asarray(mesh.faces)
    axis = np.abs(mesh.face_normals).argmax(axis=1)
    key, corner_of = np.unique(np.stack([f.ravel(), np.repeat(axis, 3)], axis=1), axis=0, return_inverse=True)
    src, ax = key[:, 0], key[:, 1]
    pos = v[src].astype(np.float32)
    other = np.array([[2, 1], [0, 2], [0, 1]])[ax]
    uv = (np.take_along_axis(pos, other, axis=1) / tile).astype(np.float32)
    # No globo do olho o UV é um ponto só: sem relevo de pelo em cima da íris.
    uv[np.any([np.linalg.norm(pos - c, axis=1) < info['eye_r'] * 1.09 for c in info['eyes']], axis=0)] = 0
    if 'bare' in info:                                                             # bico: liso, sem pena
        uv[info['bare'](pos.astype(float))] = 0
    idx = corner_of.reshape(-1, 3).astype(np.uint32)
    image = io.BytesIO()
    Image.fromarray(detail_normals(kind)).save(image, 'PNG', optimize=True)

    chunks, views, offset = [], [], 0
    for data in (pos.tobytes(), nrm[src].tobytes(), rgba[src].tobytes(), uv.tobytes(), idx.tobytes(), image.getvalue()):
        views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(data)})
        chunks.append(data + b'\0' * (-len(data) % 4))
        offset += len(chunks[-1])
    lo, hi = pos.min(axis=0), pos.max(axis=0)
    n = len(pos)
    doc = {
        'asset': {'version': '2.0', 'generator': 'build-creature-heads.py'}, 'scene': 0,
        # Enquadramento (o Studio lê dos extras da cena): o mesmo tamanho de cabeça em todas, com os olhos
        # na mesma altura. Sem isso o pescoço comprido da onça e da águia empurrava os olhos para fora do quadro.
        'scenes': [{'nodes': [0], 'extras': {'fit': round(3.7 * float((hi - lo).max()), 3), 'lift': round(3.7 * (float(lo[1] + hi[1]) / 2 + 0.042), 3)}}],
        'nodes': [{'mesh': 0, 'name': name}],
        'meshes': [{'name': name, 'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'COLOR_0': 2, 'TEXCOORD_0': 3}, 'indices': 4, 'material': 0}]}],
        'accessors': [
            {'bufferView': 0, 'componentType': 5126, 'count': n, 'type': 'VEC3', 'min': lo.tolist(), 'max': hi.tolist()},
            {'bufferView': 1, 'componentType': 5126, 'count': n, 'type': 'VEC3'},
            {'bufferView': 2, 'componentType': 5121, 'count': n, 'type': 'VEC4', 'normalized': True},
            {'bufferView': 3, 'componentType': 5126, 'count': n, 'type': 'VEC2'},
            {'bufferView': 4, 'componentType': 5125, 'count': idx.size, 'type': 'SCALAR'},
        ],
        'bufferViews': views, 'buffers': [{'byteLength': offset}],
        'images': [{'bufferView': 5, 'mimeType': 'image/png'}], 'textures': [{'source': 0, 'sampler': 0}],
        'samplers': [{'wrapS': 10497, 'wrapT': 10497, 'magFilter': 9729, 'minFilter': 9987}],
        'materials': [{'name': 'pele', 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': info['rough']},
                       'normalTexture': {'index': 0, 'scale': strength}}],
    }
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' ' * (-len(text) % 4)
    path = f'{OUT}/{name}.glb'
    with open(path, 'wb') as out:
        out.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(text) + 8 + offset))
        out.write(struct.pack('<I4s', len(text), b'JSON') + text)
        out.write(struct.pack('<I4s', offset, b'BIN\0') + b''.join(chunks))
    v = pos

    (cx, cy, cz), (tz, ty) = info['corner'], info['tip']
    # O ponto do olho é o meio da íris, na superfície do globo (é o que um clique daria): o rig
    # acha a esfera a partir dele e da normal ali.
    right, left = ([float(q) for q in c + info['eye_r'] * gaze(c)] for c in info['eyes'])
    recipe = {
        'landmarks': {
            'eyeLeft': left, 'eyeRight': right, 'mouthLeft': [-cx, cy, cz], 'mouthRight': [cx, cy, cz],
            'upperLip': [0, ty + 0.004, tz], 'lowerLip': [0, ty - 0.004, tz], 'forward': [0, 0, 1],
        },
        'gain': 1, 'mouth': True, 'eyes': True, 'hair': False, 'presetId': info['preset'], 'savedAt': 0,
    }
    json.dump(recipe, open(f'{OUT}/{name}.rig.json', 'w'))
    print(name, len(v), 'vértices', len(mesh.faces), 'faces', 'caixa', mesh.bounds.round(3).tolist())


for name, make in (('lobo', lobo), ('dragao', dragao), ('onca', onca), ('ave', ave)):
    if len(sys.argv) < 3 or name in sys.argv[2:]:
        write(name, *make())
