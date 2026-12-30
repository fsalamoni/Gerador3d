"""Recorte do fundo, com um rembg falso que apaga os ombros (precisa de opencv):
python worker-3dgen/tests/test_recorte.py"""
import os, sys, types
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import numpy as np
from PIL import Image, ImageDraw
import backends

# rembg falso: "apaga os ombros" (só devolve a cabeça)
def remove(rgb, session=None):
    a = Image.new("L", rgb.size, 0)
    ImageDraw.Draw(a).ellipse((180, 80, 330, 260), fill=255)
    out = rgb.copy(); out.putalpha(a); return out
sys.modules["rembg"] = types.SimpleNamespace(remove=remove)
backends._get_rembg_session = lambda: None

img = Image.new("RGB", (512, 512), (200, 200, 205))
d = ImageDraw.Draw(img)
d.ellipse((180, 80, 330, 260), fill=(40, 90, 200))        # cabeça
d.rectangle((90, 240, 420, 512), fill=(20, 20, 25))       # ombros encostam na borda de baixo
out = backends._recortar(img)
a = np.asarray(out.getchannel("A"))
print("ombros mantidos:", a[400, 250] > 200, "fundo fora:", a[20, 20] < 50, "cabeca:", a[170, 255] > 200)
assert a[400, 250] > 200 and a[20, 20] < 50 and a[170, 255] > 200

rgba = out
assert backends._recortar(rgba) is rgba
pal = rgba.convert("P"); pal.info["transparency"] = 0
assert backends._recortar(pal).mode == "RGBA"
# Cena escura: a figura clareia sem mudar o matiz. Figura escura mas bem iluminada fica como está.
def figura(pele, brilho):
    f = Image.new("RGBA", (200, 200), (0, 0, 0, 0)); d = ImageDraw.Draw(f)
    d.rectangle((40, 20, 160, 199), fill=pele + (255,)); d.rectangle((60, 40, 120, 90), fill=brilho + (255,)); return f
noite, dia = figura((40, 20, 10), (90, 45, 22)), figura((40, 20, 10), (220, 160, 130))
assert backends._clarear(dia) is dia
clara = backends._clarear(noite)
antes, depois = (np.asarray(f).astype(float)[60, 90] for f in (noite, clara))
assert depois[0] > 1.3 * antes[0] and np.allclose(depois[:3] / depois[0], antes[:3] / antes[0], atol=.02)
assert (np.asarray(clara)[..., 3] == np.asarray(noite)[..., 3]).all()
# Nuca de cabelo preto num personagem bem iluminado: vale a medida da frente, não a dela.
nuca = figura((12, 10, 9), (30, 26, 24))
assert backends._clarear(nuca, backends._gama(dia)) is nuca and backends._clarear(nuca) is not nuca

# Ombro escuro que sai meio transparente: a segunda olhada, na imagem clareada, o traz inteiro.
def indeciso(rgb, session=None):
    vistas.append(1)
    firme = rgb.getpixel((250, 400))[0] > 40  # só enxerga o ombro quando ele clareia
    a = Image.new("L", rgb.size, 0); d = ImageDraw.Draw(a)
    d.ellipse((180, 80, 330, 260), fill=255); d.rectangle((90, 240, 420, 511), fill=255 if firme else ombro)
    out = rgb.copy(); out.putalpha(a); return out
sys.modules["rembg"].remove = indeciso
cheia = Image.effect_noise((512, 512), 90).convert("RGB")  # fundo irregular: sem grabCut
ImageDraw.Draw(cheia).rectangle((90, 240, 420, 511), fill=(20, 20, 25))
vistas, ombro = [], 90
assert backends._recortar(cheia).getpixel((250, 400))[3] == 255 and len(vistas) == 3
vistas, ombro = [], 0  # recorte decidido: uma olhada só, nada muda
assert backends._recortar(cheia).getpixel((250, 400))[3] == 0 and len(vistas) == 1
print("ok")

# Testa cinza em fundo cinza, sem degrau de cor entre os dois: o que o rembg deu como certo não é "sobra de fundo".
yy, xx = np.mgrid[:512, :512]
cinza = 205 - 60 * np.clip((yy - 60) / 200, 0, 1) * (np.abs(xx - 256) < 120)
cinza[330:, 90:420] = 30
dentro = np.zeros((512, 512), bool); dentro[60:, 136:376] = True; dentro[330:, 90:420] = True
def sabe(rgb, session=None):
    out = rgb.copy(); out.putalpha(Image.fromarray((dentro * 255).astype("uint8"))); return out
sys.modules["rembg"].remove = sabe
testa = np.asarray(backends._recortar(Image.fromarray(np.repeat(cinza[..., None], 3, 2).astype("uint8"))).getchannel("A"))
assert testa[90:320, 150:360].min() > 200

# Fundo liso: a rede de visão confunde a capa com o fundo, mas a cor dela diz que é figura. Só com paisagem é que não.
try:
    import torch
except ImportError:
    torch = None
if torch:
    class Olho(torch.nn.Module):
        def __init__(self):
            super().__init__(); self.p = torch.nn.Parameter(torch.zeros(1))
        def forward(self, x, output_hidden_states=True):
            pele = torch.nn.functional.avg_pool2d(x[:, :1] - x[:, 2:], 14).flatten() > .5
            t = torch.stack([pele.float(), (~pele).float()], -1)
            return types.SimpleNamespace(hidden_states=[torch.cat([t[:1], t])[None]] * 24)
    def nota(ceu):
        f = np.full((512, 512, 3), 200, "uint8"); f[80:300, 180:330] = (220, 130, 90); f[300:, 90:420] = 35
        if ceu: f[250:] = np.where(f[250:] == 200, np.uint8(60), f[250:])
        a = np.zeros((512, 512), "float32"); a[80:300, 180:330] = 1
        return backends._parece_figura(Olho(), Image.fromarray(f), a)
    n = nota(False)
    assert n[55, 37] > .5 and n[25, 37] > .5 and n[10, 5] < .5 and n[60, 5] < .5
    assert nota(True)[60, 5] < .5

# O recorte perdeu um ombro inteiro e a rede de visão o devolve; onde ela erra e a cor é a do fundo, nada entra.
sorte = np.random.default_rng(0)
foto = np.full((512, 512, 3), (90, 110, 80), "int16")
foto[80:300, 180:330] = (180, 140, 120)                  # cabeça
foto[260:, 60:450] = (90, 40, 30)                        # peito e ombros
foto = Image.fromarray((foto + sorte.integers(-9, 9, foto.shape)).clip(0, 255).astype("uint8"))
certo = np.zeros((512, 512), "uint8"); certo[80:300, 180:330] = certo[260:, 60:450] = 255
falho = certo.copy(); falho[260:, :200] = 0              # sem o ombro esquerdo
corte = foto.copy(); corte.putalpha(Image.fromarray(falho))
grade = np.asarray(Image.fromarray(certo).resize((74, 74), Image.BOX)).astype("float32") / 255
grade[20:34, 50:64] = 1                                  # palpite errado da rede, no fundo
backends._parece_figura = lambda *a: grade
novo = np.asarray(backends._conferir_corte(corte, foto, None))
print("ombro de volta:", novo[400, 100, 3], "cor da foto:", novo[400, 100, :3], "palpite no fundo:", novo[190, 400, 3])
assert novo[300:500, 80:190, 3].mean() > 250 and abs(int(novo[400, 100, 0]) - 90) < 12
assert novo[160:220, 360:430, 3].max() == 0 and novo[20, 20, 3] == 0 and novo[170, 255, 3] == 255
inteiro = foto.copy(); inteiro.putalpha(Image.fromarray(certo))
grade[20:34, 50:64] = 0
assert (np.asarray(backends._conferir_corte(inteiro, foto, None)) == np.asarray(inteiro)).all()

# Fundo liso que escurece no pé da foto: a sobra presa ao ombro sai; a roupa cinza, com contorno, fica.
x = np.full((512, 512, 3), 205, "float32")
x[300:, :120] -= np.linspace(0, 45, 212)[:, None, None]
x[260:, 120:400] = 150
figura = np.zeros((512, 512), bool); figura[260:, 120:400] = figura[400:, :120] = True
sobra = backends._fundo_liso(x.astype("uint8"), figura)
print("sobra tirada:", sobra[410:500, 5:100].mean(), "roupa mantida:", 1 - sobra[280:500, 130:390].mean())
assert sobra[410:500, 5:100].mean() > .95 and not sobra[280:500, 130:390].any()
print("ok 2")
