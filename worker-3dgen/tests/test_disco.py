"""Modelo já baixado abre sem rede. Rode: python tests/test_disco.py"""
import sys, tempfile, types
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backends  # noqa: E402

OK = []
def check(n, c): print(("PASS" if c else "FAIL"), "-", n); OK.append(bool(c))

class SemRede(OSError): pass
pasta = Path(tempfile.mkdtemp()); (pasta / "forma").mkdir(); (pasta / "forma" / "model.bin").write_bytes(b"x")
rede = [False]; pedidos = []; fora = []
def baixar(repo_id, allow_patterns=None, local_files_only=False, ignore_patterns=None):
    pedidos.append(local_files_only); fora[:] = ignore_patterns or []
    if repo_id == "nunca": raise SemRede("rede") if not local_files_only else ValueError("cache")
    if not local_files_only and not rede[0]: raise SemRede("certificado")
    return str(pasta)
def tenta(*a, **k):
    try: return hub.snapshot_download(*a, **k)
    except Exception as e: return type(e).__name__

hub = types.SimpleNamespace(snapshot_download=baixar, hf_hub_download=baixar)
with mock.patch.dict(sys.modules, {"huggingface_hub": hub}):
    backends._ensure_local_repo_on_path(); um = hub.snapshot_download
    backends._ensure_local_repo_on_path()
    check("embrulha uma vez só", hub.snapshot_download is um and um is not baixar)
    check("sem rede: usa o disco", tenta("m", allow_patterns=["forma/*"]) == str(pasta))
    check("sem rede e sem o modelo: erro da rede", tenta("m", allow_patterns=["outra/*"]) == "SemRede" and tenta("nunca") == "SemRede")
    rede[0] = True; pedidos.clear()
    check("com rede: nada muda", tenta("m", allow_patterns=["forma/*"]) == str(pasta) and pedidos == [False])
    # O que o repositório tem e o que o app abre: só o formato repetido fica de fora.
    from fnmatch import fnmatch
    fica = lambda f: not any(fnmatch(f, q) for q in fora)
    check("não baixa os mesmos pesos duas vezes", not any(map(fica, ["hunyuan3d-dit-v2-mini/model.fp16.ckpt", "hunyuan3d-dit-v2-mv/model.fp16.ckpt",
          "hunyuan3d-vae-v2-mini-turbo/model.fp16.ckpt", "hunyuan3d-paint-v2-0-turbo/unet/diffusion_pytorch_model.safetensors"])))
    check("baixa tudo o que abre", all(map(fica, ["hunyuan3d-dit-v2-mini/model.fp16.safetensors", "hunyuan3d-paint-v2-0-turbo/unet/diffusion_pytorch_model.bin",
          "hunyuan3d-paint-v2-0-turbo/unet/modules.py", "hunyuan3d-paint-v2-0-turbo/vae/diffusion_pytorch_model.bin", "hunyuan3d-paint-v2-0-turbo/text_encoder/pytorch_model.bin"])))
print("\nRESULT:", "ALL PASS" if all(OK) else "SOME FAILED", f"({sum(OK)}/{len(OK)})")
sys.exit(0 if all(OK) else 1)
