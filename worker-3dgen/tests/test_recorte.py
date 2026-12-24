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
print("ok")
