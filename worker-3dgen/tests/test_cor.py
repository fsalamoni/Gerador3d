"""Correções de cor e limpeza do Hunyuan, sem GPU: python worker-3dgen/tests/test_cor.py"""
import os
import sys

import numpy as np
import trimesh
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import backends  # noqa: E402

# Pedaço solto pequeno sai; a peça principal fica inteira.
grande = trimesh.creation.icosphere(subdivisions=3)
solto = trimesh.creation.box(extents=(.01, .01, .01))
solto.apply_translation((3, 0, 0))
mesh = trimesh.util.concatenate([grande, solto])
backends._tirar_soltos(mesh)
assert len(mesh.faces) == len(grande.faces), len(mesh.faces)

# Os furos que a limpeza abre são fechados, um centro por furo, com as faces viradas para fora.
furada = grande.copy()
perto = np.linalg.norm(furada.triangles_center - furada.vertices[0], axis=1) < .3
furada.update_faces(~perto & (np.arange(len(furada.faces)) != 700))
assert not furada.is_watertight
backends._tapar_furos(furada)
assert furada.is_watertight and furada.is_winding_consistent and len(furada.vertices) == len(grande.vertices) + 2
assert abs(furada.volume / grande.volume - 1) < .02, furada.volume
antes = len(grande.faces)
backends._tapar_furos(grande)
assert len(grande.faces) == antes
sem_solda = trimesh.Trimesh(grande.triangles.reshape(-1, 3), np.arange(3 * antes).reshape(-1, 3), process=False)
backends._tapar_furos(sem_solda)
assert len(sem_solda.faces) == antes

# Depois da redução: uma dobra (dois triângulos colados) e duas peças que se tocam numa aresta.
a, b = trimesh.creation.box(), trimesh.creation.box()
b.apply_translation((1, 1, 0))
toca = trimesh.util.concatenate([a, b])
toca.merge_vertices()
f = np.vstack([toca.faces, [[0, 1, 2], [2, 1, 0]]])


def por_aresta(faces):
    return np.unique(np.sort(np.asarray(faces)[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2), 1), axis=0, return_counts=True)[1]


assert por_aresta(f).max() == 4
v, f = backends._sem_dobras(toca.vertices, f)
assert (por_aresta(f) == 2).all(), por_aresta(f)
v, f = backends._sem_dobras(grande.vertices, grande.faces)
assert np.array_equal(f, grande.faces) and np.array_equal(v, grande.vertices)  # malha limpa não muda

# Roupa escura que o "delight" leva a preto volta à cor da foto; a pele não clareia.
foto = np.zeros((128, 128, 4), "uint8")
foto[..., 3] = 255
foto[:64, :, :3] = (20, 100, 150)   # pele
foto[64:, :, :3] = (22, 18, 16)     # roupa escura


def delight(imagem):
    a = np.asarray(imagem.convert("RGB")).astype("float32")
    a[:64] *= 1.2   # clareia a pele
    a[64:] *= .15   # esmaga a roupa
    return Image.fromarray(a.clip(0, 255).astype("uint8"))


saida = np.asarray(backends._tirar_luz(delight, Image.fromarray(foto))).astype("float32")
assert not np.isnan(saida).any()
assert saida[100, 64].mean() > 12, saida[100, 64]          # roupa não foi a preto
assert saida[20, 64].mean() < 100, saida[20, 64]           # pele puxada de volta (sem correção: 130)
print("RESULT: ALL PASS")

# Peça solta: a folha ao lado da orelha sai, a ponta de chifre fica.
corpo = trimesh.creation.icosphere(subdivisions=6)
folha = trimesh.creation.icosphere(subdivisions=3)
folha.apply_scale([.02, .3, .3])
folha.apply_translation([1.5, 0, 0])
chifre = trimesh.creation.icosphere(subdivisions=3)
chifre.apply_scale(.2)
chifre.apply_translation([-1.5, 0, 0])
tudo = trimesh.util.concatenate([corpo, folha, chifre])
backends._tirar_soltos(tudo)
usados = tudo.vertices[tudo.faces].reshape(-1, 3)
assert usados[:, 0].max() < 1.1 and usados[:, 0].min() < -1.6, "folha fora, chifre dentro"
print("ok: folha solta")
