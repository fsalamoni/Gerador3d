"""Projeção da foto sobre a pintura, sem GPU: python worker-3dgen/tests/test_foto.py"""
import os
import sys
import types

import numpy as np
import torch
import trimesh
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import backends  # noqa: E402
import torch_rasterizer as tr  # noqa: E402

LADO = 512


class Render:
    """O mínimo do MeshRender: um elipsoide com o atlas partido em frente (esquerda) e costas."""

    def __init__(self):
        m = trimesh.creation.icosphere(subdivisions=4)
        v = np.asarray(m.vertices) * (.3, .3, .5)
        frente = v[m.faces][:, :, 1].mean(1) > 0
        pos, uv, tri = [], [], []
        for lado, f in ((0, m.faces[frente]), (1, m.faces[~frente])):
            usados, inv = np.unique(f, return_inverse=True)
            tri.append(inv.reshape(-1, 3) + sum(map(len, pos)))
            pos.append(v[usados])
            uv.append(np.c_[(v[usados][:, 0] / .7 + .5) * .48 + .01 + lado * .5, v[usados][:, 2] / 1.1 + .5])
        self.vtx_pos = torch.tensor(np.concatenate(pos), dtype=torch.float32)
        self.vtx_uv = torch.tensor(np.concatenate(uv), dtype=torch.float32)
        self.pos_idx = self.uv_idx = torch.tensor(np.concatenate(tri)).int()
        self.texture_size = (LADO, LADO)

    def uv_feature_map(self, x):
        c = torch.cat([self.vtx_uv * 2 - 1, torch.zeros(len(x), 1), torch.ones(len(x), 1)], 1)
        return tr.interpolate(x[None].contiguous(), *tr.rasterize_image(c, self.uv_idx, None, *self.texture_size),
                              self.uv_idx)[0]


def elipse(a, b, n=600):
    y, x = np.mgrid[:n, :n] - n / 2
    f = np.zeros((n, n, 4), "uint8")
    f[..., :3] = (200, 60, 40)
    f[..., 3] = ((x / a) ** 2 + (y / b) ** 2 < 1) * 255
    return Image.fromarray(f, "RGBA")


r = Render()
pintura = torch.tensor([.3, .3, .6]).expand(LADO, LADO, 3).clone()
foto = elipse(156, 260)
nova, aviso = backends._projetar_foto(r, pintura.clone(), foto)
assert "foto projetada" in aviso, aviso
centro, costas = nova[LADO // 2, 128].numpy(), nova[LADO // 2, 384].numpy()
alvo = np.array([200, 60, 40]) / 255
assert np.abs(centro - alvo).max() < .02, centro              # de frente: a cor da foto
assert np.abs(costas - alvo).sum() < np.abs(np.array([.3, .3, .6]) - alvo).sum(), costas  # costas acompanham

# O acerto de cor muda a cor das costas, não apaga o desenho fino da pintura.
fina = pintura + .04 * (torch.arange(LADO) // 2 % 2 * 2 - 1)[None, :, None]
nova, aviso = backends._projetar_foto(r, fina.clone(), foto)
assert "foto projetada" in aviso, aviso
miolo = (slice(LADO // 2 - 60, LADO // 2 + 60), slice(324, 444))


def detalhe(t):
    g = t[miolo].mean(2)
    return float((g[:, 2:] - g[:, :-2]).abs().mean())


assert detalhe(nova) > .8 * detalhe(fina), (detalhe(nova), detalhe(fina))

# Silhueta que não bate, ou foto sem recorte: a pintura fica como estava.
for ruim in (elipse(280, 60), foto.convert("RGB"), None):
    igual, aviso = backends._projetar_foto(r, pintura.clone(), ruim)
    assert torch.equal(igual, pintura) and "não projetada" in aviso, aviso

# Encaixado no pipeline: liga por padrão, HUNYUAN_PAINT_PHOTO=0 desliga, falha não derruba a pintura.
pipe = types.SimpleNamespace(recenter_image=lambda im, b: im, models={"delight_model": None}, render=r)
backends._corrigir_pintura(pipe)
mascara = np.full((LADO, LADO), 255, "uint8")
pipe.recenter_image(foto)
ligada = pipe.texture_inpaint(pintura.clone(), mascara)[LADO // 2, 128].numpy()
assert np.abs(ligada - alvo).max() < .02, ligada
os.environ["HUNYUAN_PAINT_PHOTO"] = "0"
desligada = pipe.texture_inpaint(pintura.clone(), mascara)[LADO // 2, 128].numpy()
assert np.abs(desligada - (.3, .3, .6)).max() < .02, desligada
os.environ["HUNYUAN_PAINT_PHOTO"] = "1"
backends._encaixar_foto = lambda *a: 1 / 0
falhou = pipe.texture_inpaint(pintura.clone(), mascara)[LADO // 2, 128].numpy()
assert np.abs(falhou - (.3, .3, .6)).max() < .02, falhou
print("RESULT: ALL PASS")
