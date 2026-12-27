"""Projeção da foto sobre a pintura, sem GPU: python worker-3dgen/tests/test_foto.py"""
import os
import sys
import types

import cv2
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

# Foto tirada de lado e em perspectiva: a malha é girada até a silhueta bater, e cada metade da foto
# (vermelha em x > 0, verde em x < 0) cai na metade certa. Colada de frente, a divisa sairia do lugar.
torto = Render()
x, y, z = torto.vtx_pos.T
torto.vtx_pos = torch.stack([x * .9 + (z > 0) * z * .5, y * .5 + (z < 0) * z * .5, z], 1)
v = backends._olhar(torto.vtx_pos, -25, 0, 2.5)
clip = torch.stack([-v[:, 0] / .6, v[:, 2] / .6, -v[:, 1] / 2, torch.ones(len(v))], 1)
faces, bari = tr.rasterize_image(clip, torto.pos_idx, None, 600, 600)
lado = tr.interpolate(torto.vtx_pos[None, :, :1].contiguous(), faces, bari, torto.pos_idx)[0, ..., 0].numpy()
de_lado = np.zeros((600, 600, 4), "uint8")
de_lado[..., 0], de_lado[..., 1], de_lado[..., 3] = (lado > 0) * 200, (lado <= 0) * 200, (faces.numpy() > 0) * 255
(giro, elevacao, _), _ = backends._achar_camera(de_lado[..., 3].astype("float32") / 255, torto)[0]
assert abs(giro + 25) <= 7.5 and abs(elevacao) <= 7.5, (giro, elevacao)


def trocados(textura):
    """Fração dos pontos de frente, já cobertos pela foto, com a cor da outra metade."""
    px = torto.uv_feature_map(torto.vtx_pos)[..., 0]
    vale = (torch.arange(LADO)[None] < LADO // 2) & (px.abs() > .03) & (textura[..., 2] < .1)
    assert vale.sum() > 5000, vale.sum()
    return float((((textura[..., 0] > textura[..., 1]) != (px > 0)) & vale).sum() / vale.sum())


nova, aviso = backends._projetar_foto(torto, pintura.clone(), Image.fromarray(de_lado, "RGBA"))
assert "foto projetada" in aviso and trocados(nova) < .02, (aviso, trocados(nova))
achar, backends._achar_camera = backends._achar_camera, lambda *a: []
nova, aviso = backends._projetar_foto(torto, pintura.clone(), Image.fromarray(de_lado, "RGBA"), minimo=0)
assert trocados(nova) > .05, trocados(nova)  # sem girar, o teste de fato pega o defeito
backends._achar_camera = achar
assert achar(np.asarray(foto)[..., 3].astype("float32") / 255, r) == []  # foto de frente não gira

# Silhueta igual de todos os lados: quem decide se a foto é de frente ou de 30 graus é o desenho.
manchas = cv2.GaussianBlur(np.random.default_rng(2).random((LADO, LADO, 3)).astype("float32"), (0, 0), 6)
manchas = ((manchas - .5) * 12 + .5).clip(0, 1)
redondo = Render()


def fotografar(camera):
    v = backends._olhar(redondo.vtx_pos, *camera)
    clip = torch.stack([-v[:, 0] / .6, v[:, 2] / .6, -v[:, 1] / 2, torch.ones(len(v))], 1)
    faces, bari = tr.rasterize_image(clip, redondo.pos_idx, None, 600, 600)
    uv = tr.interpolate(redondo.vtx_uv[None].contiguous(), faces, bari, redondo.uv_idx)[0].numpy() * (LADO - 1)
    cores = cv2.remap(manchas, uv[..., 0].astype("float32"), uv[..., 1].astype("float32"), cv2.INTER_LINEAR)
    return np.dstack([cores, (faces.numpy() > 0).astype("float32")])


backends._achar_camera = lambda *a: [((-30, 0, 0), .95), ((30, 0, 0), .94)]
for certa, foi in (((0, 0, 0), (0, 0, 0)), ((30, 0, 0), (30, 0, 0)), ((-30, 0, 0), (-30, 0, 0)), ((90, 0, 0), None)):
    achada = backends._escolher_camera(fotografar(certa), torch.tensor(manchas), redondo)
    assert achada == foi, (certa, achada)
# Foto parecida só em parte (acordo de uns 0,37): gira se ganha longe da frente; se empata, fica de fora.
certa, frente, outra = (fotografar((g, 0, 0)) for g in (30, 0, 90))
fraca, empate = certa.copy(), certa.copy()
fraca[..., :3] = certa[..., :3] * .275 + outra[..., :3] * .725
empate[..., :3] = (certa[..., :3] + frente[..., :3]) * .225 + outra[..., :3] * .55
for duvidosa, foi in ((fraca, (30, 0, 0)), (empate, None)):
    achada = backends._escolher_camera(duvidosa, torch.tensor(manchas), redondo)
    assert achada == foi, achada
# A silhueta passa do ponto (um nobre: 30 graus com o rosto a 20): o desenho acerta o ângulo.
backends._achar_camera = lambda *a: [((30, 0, 0), .95)]
achada = backends._escolher_camera(fotografar((20, 0, 0)), torch.tensor(manchas), redondo)
assert abs(achada[0] - 20) <= 2.5 and abs(achada[1]) <= 2.5, achada
# A silhueta não indica giro nenhum (busto): de frente só se o desenho concordar. Um giro pequeno que o
# desenho confirme serve; num grande a foto fica de fora, senão o bico da águia saía duas vezes.
backends._achar_camera = lambda *a: []
for certa, foi in ((0, 0), (15, 15), (-15, -15), (45, None), (-45, None)):
    achada = backends._escolher_camera(fotografar((certa, 0, 0)), torch.tensor(manchas), redondo)
    assert (achada and achada[0]) == foi, (certa, achada)
de_lado = Image.fromarray((fotografar((45, 0, 0)) * 255).round().astype("uint8"), "RGBA")
igual, aviso = backends._projetar_foto(redondo, torch.tensor(manchas), de_lado)
assert torch.equal(igual, torch.tensor(manchas)) and "em dúvida" in aviso, aviso
backends._achar_camera = achar

# Foto extra das costas: cai nas costas e não mexe na frente. Sem extras, o resultado é o mesmo de antes.
def imagem(camera, cor=1.):
    f = fotografar(camera)
    return Image.fromarray((np.dstack([f[..., :3] * cor, f[..., 3]]) * 255).round().astype("uint8"), "RGBA")


verdade, borrada = torch.tensor(manchas), torch.tensor(cv2.GaussianBlur(manchas, (0, 0), 3))
so_frente = backends._projetar_foto(redondo, borrada.clone(), imagem((0, 0, 0)))[0]
assert torch.equal(backends._projetar_foto(redondo, borrada.clone(), imagem((0, 0, 0)), extras=[])[0], so_frente)
fundura = redondo.uv_feature_map(redondo.vtx_pos)[..., 1]
e_frente, e_costas = fundura > .1, fundura < -.1


def erro(textura, onde):
    return float((textura - verdade).abs()[onde].mean())


com, aviso = backends._projetar_foto(redondo, borrada.clone(), imagem((0, 0, 0)), extras=[(imagem((180, 0, 0)), "back")])
print(aviso, "costas", erro(so_frente, e_costas), "->", erro(com, e_costas), "frente", erro(so_frente, e_frente), "->", erro(com, e_frente))
assert erro(com, e_costas) < .6 * erro(so_frente, e_costas) and erro(com, e_frente) < 1.1 * erro(so_frente, e_frente)
# Silhueta que não bate, ou desenho que não é o deste modelo num lado: a extra fica de fora.
ruido_lado = np.asarray(imagem((90, 0, 0))).copy()
ruido_lado[..., :3] = ruido_lado[::-1, ::-1, :3]
for ruim, lado in ((elipse(280, 60), "back"), (Image.fromarray(ruido_lado, "RGBA"), "right")):
    igual, aviso = backends._projetar_foto(redondo, borrada.clone(), imagem((0, 0, 0)), extras=[(ruim, lado)])
    print(aviso)
    assert torch.equal(igual, so_frente) and aviso.count("não projetada") == 1, aviso
# Foto repetida da frente, mais escura: a principal ganha os empates.
igual, aviso = backends._projetar_foto(redondo, borrada.clone(), imagem((0, 0, 0)), extras=[(imagem((0, 0, 0), .7), None)])
print(aviso, float((igual - so_frente).abs()[e_frente].mean()))
assert float((igual - so_frente).abs()[e_frente].mean()) < .01, aviso
# Do pedido até a pintura: só entra foto com lado dito, a frontal não se repete, arquivo ruim não derruba.
backends._recortar, recortar = lambda im: im.convert("RGBA"), backends._recortar
import tempfile
with tempfile.TemporaryDirectory() as pasta:
    caminhos = [os.path.join(pasta, f"{i}.png") for i in range(4)]
    for c in caminhos[:3]:
        foto.save(c)
    assert backends._fotos_extras(caminhos, None) == []
    assert [l for _, l in backends._fotos_extras(caminhos, ["front", "back", "x", "left"])] == ["back"]
backends._recortar = recortar

# Furinhos na transparência do recorte não podem abrir círculos sem foto em volta deles.
furada = np.asarray(foto).copy()
ys, xs = np.nonzero(furada[..., 3] == 255)
furada[ys[::997], xs[::997], 3] = 200
inteira = backends._projetar_foto(r, pintura.clone(), foto)[0]
com_furos = backends._projetar_foto(r, pintura.clone(), Image.fromarray(furada, "RGBA"))[0]
diferente = float(((inteira - com_furos).abs().max(-1).values > .1).float().mean())
assert diferente < .002, diferente

# Peça da foto maior que a da malha: o que sobra na peça de trás é barrado; cor que não é da vizinha, não.
prof = np.zeros((2048, 2048), "float32")
prof[800:1200, 800:1200] = .3
inteiro = np.ones_like(prof, bool)
quadro_uv = np.stack(np.meshgrid(np.arange(2048), np.arange(2048)), -1)
cena = np.full((2048, 2048, 3), (.9, .8, .1), "float32")
cena[800:1200, 800:1200] = (.1, .5, .2)
tirada = np.full_like(cena, (.9, .8, .1))
tirada[780:1220, 780:1220] = (.1, .5, .2)
tirada[900:1100, 1220:1240] = (.8, .1, .1)
parado = np.zeros((512, 512, 2), "float32")
outra = backends._foto_de_outra_peca(cena, quadro_uv, tirada, parado, prof, inteiro)
assert outra[790, 900:1100].min() > .5 and outra[820:1180, 820:1180].max() < .1, outra[790, 1000]
assert outra[950:1050, 1230].max() < .3 and outra[:700].max() < .01, outra[1000, 1230]

# Traço escuro (narina) fora do lugar: a pintura já tem o dela à vista, então o da foto é barrado.
inteira = np.full((2048, 2048, 3), .6, "float32")
onde = np.zeros((2048, 2048), "float32")
onde[760:] = 1
narina, tirada = inteira.copy(), inteira.copy()
narina[700:740, 800:860] = .15
tirada[770:810, 800:860] = tirada[770:810, 1500:1560] = .15
dobra = backends._traco_dobrado(narina, onde, quadro_uv, tirada, parado, inteiro)
assert dobra[775:805, 805:855].min() > .5 and dobra[:, 1400:].max() < .01, dobra[790, 830]
# Se a foto cobre o traço da pintura, não há repetição; e barrar não pode descobrir outro escondido.
assert backends._traco_dobrado(narina, np.ones_like(onde), quadro_uv, tirada, parado, inteiro).max() < .01
narina[770:830, 790:900] = (.2, .7, .3)
assert backends._traco_dobrado(narina, onde, quadro_uv, tirada, parado, inteiro)[775:805, 805:855].max() < .01
# Lasca fina de foto entre degraus: o escuro que ela traz é mancha, e o resto dela fica.
onde[:] = 0
onde[:, 1000:1016] = 1
tirada = inteira.copy()
tirada[1000:1060] = .15
dobra = backends._traco_dobrado(inteira, onde, quadro_uv, tirada, parado, inteiro)
assert dobra[1010:1050, 1006].min() > .5 and dobra[1200:, 1006].max() < .01, dobra[1030, 1006]

# Um pedaço da foto que bate no lugar errado não pode puxar o ajuste fino (entortava linhas retas).
ruido = cv2.GaussianBlur(np.random.default_rng(1).random((512, 512, 3)).astype("float32"), (0, 0), 3)
ruido = ((ruido - ruido.mean()) * 6 + .5).clip(0, 1)
errada = ruido.copy()
errada[226:286, 226:286] = ruido[226:286, 216:276]
desvio = backends._fluxo_foto(ruido, errada, np.ones((512, 512), bool))
assert np.linalg.norm(desvio, axis=2).max() < 2, np.linalg.norm(desvio, axis=2).max()
# Focinho a 4% do lugar (a hiena de nariz dobrado): só o encaixe final alcança; a escolha da câmera, não.
nariz = ruido.copy()
nariz[190:320, 190:320] = np.roll(ruido, 20, 0)[190:320, 190:320]
perto, longe = (backends._fluxo_foto(ruido, nariz, np.ones((512, 512), bool), longe=k)[255, 255, 1] for k in (1, 2))
assert perto < 2 and abs(longe - 20) < 2, (perto, longe)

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
