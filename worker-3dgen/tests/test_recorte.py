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
