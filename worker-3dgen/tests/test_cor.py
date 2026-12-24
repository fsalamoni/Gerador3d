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
