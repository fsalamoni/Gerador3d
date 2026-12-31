"""Testes do motor local (sem Blender/modelo real). Rode: python tests/test_engine.py"""
import json, sys, tempfile, threading, importlib.util
from pathlib import Path
from unittest import mock

DESK = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("local_server", str(DESK / "local_server.py"))
ls = importlib.util.module_from_spec(spec); spec.loader.exec_module(ls)
from fastapi.testclient import TestClient  # noqa: E402

OK = []
def check(n, c): print(("PASS" if c else "FAIL"), "-", n); OK.append(bool(c))

data = Path(tempfile.mkdtemp(prefix="gr3d_eng_"))
client = TestClient(ls.create_app(data), base_url="http://127.0.0.1:8765")
store = ls.Store(data)

check("health ok", client.get("/api/local/health").json().get("status") == "ok")

# upload + serve
r = client.post("/api/local/upload", files={"file": ("a.glb", b"GLB" * 30, "model/gltf-binary")})
job = r.json()
check("upload succeeded", r.status_code == 200 and job["status"] == "succeeded"
      and job["outputs"]["glbUrl"].endswith("model.glb"))
check("file served", client.get(job["outputs"]["glbUrl"]).status_code == 200)
check("jobs list", any(j["id"] == job["id"] for j in client.get("/api/local/jobs").json()))
check("job 404", client.get("/api/local/jobs/nope").status_code == 404)

# receita do avatar: persiste ao lado do modelo e some com ele
ru = f"/api/local/jobs/{job['id']}/recipe"
check("receita ausente -> null", client.get(ru).json() is None)
check("receita salva", client.put(ru, json={"gain": 2}).status_code == 200)
check("receita sobrevive a reabrir", TestClient(
    ls.create_app(data), base_url="http://127.0.0.1:8765").get(ru).json() == {"gain": 2})
check("receita sem job -> 404", client.put("/api/local/jobs/nope/recipe", json={}).status_code == 404)
check("receita com imagem de fundo cabe", client.put(ru, json={"x": "a" * 900_000}).status_code == 200)
check("receita gigante -> 413", client.put(ru, json={"x": "a" * 1_600_000}).status_code == 413)

# nome dado na biblioteca
nu = f"/api/local/jobs/{job['id']}/name"
check("renomeia", client.put(nu, json={"name": "  Orc do pântano  "}).status_code == 200
      and client.get(f"/api/local/jobs/{job['id']}").json()["name"] == "Orc do pântano")
check("nome vazio -> 422", client.put(nu, json={"name": "  "}).status_code == 422)
check("nome sem job -> 404", client.put("/api/local/jobs/nope/name", json={"name": "x"}).status_code == 404)

# porta fixa: outro site não fala com o motor
check("origem do app aceita", client.get(ru, headers={"origin": "http://127.0.0.1:8765"}).status_code == 200)
check("outra origem barrada", client.post("/api/local/upload", headers={"origin": "https://exemplo.com"},
      files={"file": ("a.glb", b"x", "model/gltf-binary")}).status_code == 403)
check("host estranho barrado", client.get("/api/local/health", headers={"host": "exemplo.com"}).status_code == 403)
# lixeira: excluir guarda por 30 dias, com arquivo e receita, e dá para restaurar
ids = lambda url: [j["id"] for j in client.get(url).json()]
client.delete(f"/api/local/jobs/{job['id']}")
check("deleted", client.get(f"/api/local/jobs/{job['id']}").status_code == 404)
check("excluído sai da lista e entra na lixeira", job["id"] not in ids("/api/local/jobs") and ids("/api/local/trash") == [job["id"]])
check("arquivo do excluído continua no disco", (data / "assets" / job["id"] / "model.glb").exists())
check("restaurar devolve à lista, com nome e receita", client.post(f"/api/local/jobs/{job['id']}/restore").status_code == 200
      and client.get(f"/api/local/jobs/{job['id']}").json()["name"] == "Orc do pântano"
      and client.get(ru).json() == {"x": "a" * 900_000} and ids("/api/local/trash") == [])
check("restaurar sem job -> 404", client.post("/api/local/jobs/nope/restore").status_code == 404)
client.delete(f"/api/local/jobs/{job['id']}")
check("reabrir o app antes de 30 dias mantém a lixeira", job["id"] in ls.Store(data).jobs)
jf = data / "jobs.json"
jf.write_text(jf.read_text("utf-8").replace('"deleted_at": "2', '"deleted_at": "1'), "utf-8")  # excluído no século passado
check("passados 30 dias, sai de vez ao abrir o app", job["id"] not in ls.Store(data).jobs and not (data / "assets" / job["id"]).exists())
torn = Path(tempfile.mkdtemp())  # jobs.json estragado: id vazio não pode apagar a biblioteca
(torn / "assets" / "local_vivo").mkdir(parents=True)
(torn / "jobs.json").write_text(json.dumps([{"id": i, "deleted_at": "1999"} for i in ("", ".")]), "utf-8")
ls.Store(torn)
check("registro sem id na lixeira não apaga a biblioteca", (torn / "assets" / "local_vivo").exists())
client = TestClient(ls.create_app(data), base_url="http://127.0.0.1:8765")
store = ls.Store(data)

# Outro programa lendo o jobs.json no instante da gravação não derruba a geração (só o Windows recusa a troca).
store.put({"id": "local_presa", "status": "pending"})
held = open(data / "jobs.json", "rb")
threading.Timer(.3, held.close).start()
try:
    store.update("local_presa", status="in_progress")
    saved = ls.Store(data).jobs["local_presa"]["status"] == "in_progress"
except PermissionError:
    saved = False
check("grava com o jobs.json aberto por outro programa", saved)

# generate (mock backend)
def gen_ok(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    if progress: progress(60)
    Path(out_path).write_bytes(b"GLB" * 40)
with mock.patch.object(ls.genbackends, "generate", side_effect=gen_ok):
    j = ls.new_job("text_to_3d", prompt="a red car"); store.put(j); ls.run_generate(store, j)
check("generate succeeded", store.get(j["id"])["status"] == "succeeded")
with mock.patch.object(ls.genbackends, "generate", side_effect=lambda **k: (gen_ok(**k), "saiu sem cor")[1]):
    j = ls.new_job("text_to_3d", prompt="a red car"); store.put(j); ls.run_generate(store, j)
check("cor que falha vira aviso na tela", store.get(j["id"])["status"] == "succeeded" and store.get(j["id"])["warning"] == "saiu sem cor")

# Alta qualidade que não roda: sai o modelo simples, e a tela sabe por quê (para oferecer "Tentar de novo" ou a Configuração).
class OutOfMemoryError(RuntimeError): pass
def falls_back(error):
    def gen(backend_name, **k):
        if backend_name != "triposr": raise error
        gen_ok(backend_name, **k)
    with mock.patch.object(ls.genbackends, "generate", side_effect=gen), mock.patch.object(ls, "set_backend") as chosen:
        j = ls.new_job("text_to_3d", prompt="a red car"); j["params"]["_backend"] = "hunyuan-mini"; store.put(j); ls.run_generate(store, j)
    j = store.get(j["id"])
    return j["status"], j.get("fallback"), chosen.called, j["warning"]
status, why, switched, text = falls_back(OutOfMemoryError("CUDA out of memory. Tried to allocate 2 GiB"))
check("sem memória: sai o modelo simples, diz por quê e guarda a escolha", (status, why, switched) == ("succeeded", "memory", False) and "Feche jogos" in text and "CUDA" not in text)
check("não instalado: diz para instalar e troca a escolha", falls_back(ModuleNotFoundError("hy3dgen"))[:3] == ("succeeded", "missing", True))
check("outra falha: mostra o detalhe", falls_back(ValueError("malha vazia"))[1] == "error" and "malha vazia" in falls_back(ValueError("malha vazia"))[3])

j = ls.new_job("image_to_3d"); j["params"]["_imageDataUrl"] = ""; store.put(j); ls.run_generate(store, j)
check("image sem imagem -> failed", store.get(j["id"])["status"] == "failed")

# rig (mock Blender)
src = data / "src.glb"; src.write_bytes(b"SRC" * 20)
class FakePopen:
    def __init__(self, cmd, **k):
        self.returncode = 0
        Path(cmd[cmd.index("--out") + 1]).write_bytes(b"VRM" * 40)
        self.stdout = iter(["PROGRESS: 50 x\n", "PROGRESS: 100 y\n"])
    def wait(self): return 0
with mock.patch.object(ls.subprocess, "Popen", lambda cmd, **k: FakePopen(cmd, **k)), \
     mock.patch.object(ls.rigmod, "find_blender", return_value="blender"), \
     mock.patch.object(ls.rigmod, "find_template", return_value=""):
    j = ls.new_job("rigging", prompt=str(src)); store.put(j); ls.run_rig(store, j, str(src))
check("rig succeeded", store.get(j["id"])["status"] == "succeeded"
      and store.get(j["id"])["outputs"]["vrmUrl"].endswith("model.vrm"))

j = ls.new_job("rigging", prompt="/files/none/model.glb"); store.put(j)
ls.run_rig(store, j, "/files/none/model.glb")
check("rig fonte ausente -> failed", store.get(j["id"])["status"] == "failed")

# diagnostics
d = client.get("/api/local/diagnostics").json()
check("diagnostics shape", "rigging" in d and "generation" in d and "ready" in d["generation"])
g = d["generation"]
check("diagnostics expõe GPU/VRAM/recomendação",
      "vramGb" in g and "recommendedBackend" in g and isinstance(g.get("catalog"), dict)
      and "hunyuan" in g)
check("recomendação é um backend conhecido", g["recommendedBackend"] in ls.genbackends._BACKENDS)

# provision generation (mock o runner pesado para nao instalar de verdade)
import threading as _th
def fake_prov(data_dir):
    ls._pset(progress=100, ok=True); ls._plog("mock done"); ls._pset(active=False, done=True)
ls._free_gb = lambda p: 1
check("provision sem espaço em disco -> 507",
      client.post("/api/local/provision", json={"target": "generation"}).status_code == 507)
ls._free_gb = lambda p: 999
orig = ls.provision_generation
ls.provision_generation = fake_prov
try:
    r = client.post("/api/local/provision", json={"target": "generation"})
    check("provision start 200", r.status_code == 200)
    import time as _t
    for _ in range(20):
        st = client.get("/api/local/provision/status").json()
        if st["done"]:
            break
        _t.sleep(0.05)
    st = client.get("/api/local/provision/status").json()
    check("provision finished ok", st["done"] and st["ok"])
finally:
    ls.provision_generation = orig

# target invalido -> 400
check("provision target invalido -> 400",
      client.post("/api/local/provision", json={"target": "xpto"}).status_code == 400)

# provision hunyuan (mock o runner pesado) é um target válido
def fake_hunyuan(data_dir):
    ls._pset(progress=100, ok=True); ls._plog("mock hunyuan"); ls._pset(active=False, done=True)
orig_h = ls.provision_hunyuan
ls.provision_hunyuan = fake_hunyuan
try:
    r = client.post("/api/local/provision", json={"target": "hunyuan"})
    check("provision hunyuan start 200", r.status_code == 200)
    import time as _t2
    for _ in range(20):
        if client.get("/api/local/provision/status").json()["done"]:
            break
        _t2.sleep(0.05)
    check("provision hunyuan finished ok", client.get("/api/local/provision/status").json()["ok"])
finally:
    ls.provision_hunyuan = orig_h

# configuração com um botão: o plano sai do que o PC tem, antes de baixar qualquer coisa
RTX = {"name": "NVIDIA GeForce RTX 4060", "vramGb": 8.0, "driver": "560.94", "cap": 8.9}
def plan(gpu, free=200, cards=("Intel(R) UHD Graphics",), ready=(), weights=False):
    d = {"rigging": {"ready": "blender" in ready}, "generation": {"ready": "generation" in ready, "hunyuan": "hunyuan" in ready}}
    with mock.patch.object(ls, "_nvidia", return_value=gpu), mock.patch.object(ls, "_display_cards", return_value=list(cards)), \
         mock.patch.object(ls, "_free_gb", return_value=free), mock.patch.object(ls, "diagnostics", return_value=d), \
         mock.patch.object(ls, "_weights_ok", side_effect=lambda t: weights or t == "blender"):
        return {i["id"]: i for i in client.get("/api/local/setup").json()["items"]}
states = lambda p: [p[k]["state"] for k in ("blender", "generation", "hunyuan")]
p = plan(RTX, ready=("blender",))
check("plano: placa de 8 GB instala tudo", states(p) == ["installed", "install", "install"])
p = plan({**RTX, "vramGb": 6.0}, ready=("blender",))
check("plano: placa de 6 GB fica sem a alta qualidade, com o motivo", states(p) == ["installed", "install", "blocked"] and "6 GB" in p["hunyuan"]["reason"] and not p["hunyuan"]["yours"])
p = plan(None, ready=("blender",))
check("plano: sem NVIDIA não baixa nada e diz a placa que achou", states(p) == ["installed", "blocked", "blocked"] and "Intel" in p["generation"]["reason"] and "text" not in p)
p = plan(None, cards=("NVIDIA GeForce RTX 3060",), ready=("blender",))
check("plano: NVIDIA sem driver manda instalar o driver", p["generation"]["driver"] and p["generation"]["yours"] and p["generation"]["state"] == "blocked")
check("plano: driver antigo", plan({**RTX, "driver": "471.11"})["generation"]["driver"])
check("plano: placa antiga demais", states(plan({**RTX, "name": "GTX 1080", "cap": 6.1}, ready=("blender",)))[1] == "blocked")
p = plan(RTX, free=15, ready=("blender",))
check("plano: disco para uma parte só", states(p) == ["installed", "install", "blocked"] and p["hunyuan"]["yours"] and "depois do resto" in p["hunyuan"]["reason"])
check("plano: disco cheio", states(plan(RTX, free=3, ready=("blender",))) == ["installed", "blocked", "blocked"])
check("plano: programa sem os modelos ainda falta", states(plan(RTX, ready=("blender", "generation", "hunyuan"))) == ["installed", "install", "install"])
check("plano: tudo pronto", states(plan(RTX, ready=("blender", "generation", "hunyuan"), weights=True)) == ["installed"] * 3)

# a cadeia: um pedido só, a tela nunca vê "terminou" no meio, e a falha sobrevive a reabrir
def chain(broken=None):
    ran, seen_done = [], []
    def fake(step):
        def run(data_dir):
            ran.append(step)
            ls._pset(ok=step != broken, error="caiu a internet" if step == broken else None)
            ls._pset(active=False, done=True)
            seen_done.append(client.get("/api/local/provision/status").json()["done"])
        return run
    ls.PROVISION.update(active=True, done=False)
    with mock.patch.multiple(ls, provision_blender=fake("blender"), provision_generation=fake("generation"), provision_hunyuan=fake("hunyuan")):
        ls.run_setup(data, ["blender", "generation", "hunyuan"])
    return ran, seen_done, client.get("/api/local/provision/status").json()
ran, mid, st = chain()
check("cadeia: instala as três partes e só termina no fim", ran == ["blender", "generation", "hunyuan"] and not any(mid) and st["done"] and st["ok"] and not st["active"])
ran, mid, st = chain("generation")
p = plan(RTX, ready=("blender", "generation"), weights=True)
check("cadeia: falha para ali, e a metade instalada não passa por pronta", ran == ["blender", "generation"] and not st["ok"]
      and p["generation"]["error"] == "caiu a internet" and states(p) == ["installed", "install", "install"])
chain()
check("cadeia: tentar de novo limpa a falha", states(plan(RTX, ready=("blender", "generation", "hunyuan"), weights=True)) == ["installed"] * 3)
with mock.patch.object(ls, "setup_info", return_value={"items": []}):
    check("configurar sem nada a fazer -> 409", client.post("/api/local/provision", json={"target": "setup"}).status_code == 409)

# config get/set backend
cfg = client.get("/api/local/config").json()
check("config has backend + list", "backend" in cfg and isinstance(cfg.get("backends"), list))
client.post("/api/local/config", json={"backend": "triposr"})
check("config set persists", client.get("/api/local/config").json()["backend"] == "triposr")

# generate honra params (mock recebe params)
seen = {}
def gen_capture(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    seen["backend"] = backend_name; seen["params"] = params or {}
    Path(out_path).write_bytes(b"GLB" * 10)
with mock.patch.object(ls.genbackends, "generate", side_effect=gen_capture):
    j = ls.new_job("text_to_3d", prompt="carro")
    j["params"]["_genParams"] = {"mcResolution": 512, "removeBg": True}
    j["params"]["_backend"] = "triposr"
    store.put(j); ls.run_generate(store, j)
check("generate passa mcResolution", seen.get("params", {}).get("mcResolution") == 512)
check("generate usa backend escolhido", seen.get("backend") == "triposr")

# regressão: log com caracteres não-ASCII (→, ç, ã) NÃO pode levantar exceção
try:
    ls._plog("Geração 3D instalada! Você já pode gerar texto/imagem → 3D.")
    check("plog é seguro com unicode (→/acentos)", True)
except Exception:
    check("plog é seguro com unicode (→/acentos)", False)

# regressão: backend indisponível (ImportError) cai para TripoSR
def gen_fallback(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    if backend_name == "hunyuan":
        raise ModuleNotFoundError("No module named 'hy3dshape'")
    Path(out_path).write_bytes(b"GLB" * 10)
IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMCAQDJrPU4AAAAAElFTkSuQmCC"
ls.set_backend(data, "hunyuan")
with mock.patch.object(ls.genbackends, "generate", side_effect=gen_fallback):
    j = ls.new_job("image_to_3d", prompt="x")
    j["params"]["_imageDataUrl"] = IMG
    j["params"]["_backend"] = "hunyuan"
    store.put(j); ls.run_generate(store, j)
check("backend indisponível cai p/ TripoSR", store.get(j["id"])["status"] == "succeeded")
check("config volta p/ triposr", client.get("/api/local/config").json()["backend"] == "triposr")

# regressão: falha de RUNTIME (ex.: GPU sem VRAM) também cai p/ TripoSR, mas
# PRESERVA a escolha do usuário (o erro pode ser transitório).
def gen_runtime_fail(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    if backend_name == "hunyuan-mini":
        raise RuntimeError("CUDA out of memory")
    Path(out_path).write_bytes(b"GLB" * 10)
ls.set_backend(data, "hunyuan-mini")
with mock.patch.object(ls.genbackends, "generate", side_effect=gen_runtime_fail):
    j = ls.new_job("image_to_3d", prompt="y")
    j["params"]["_imageDataUrl"] = IMG
    j["params"]["_backend"] = "hunyuan-mini"
    store.put(j); ls.run_generate(store, j)
check("falha de runtime cai p/ TripoSR", store.get(j["id"])["status"] == "succeeded")
check("falha de runtime preserva backend escolhido",
      client.get("/api/local/config").json()["backend"] == "hunyuan-mini")

# multi-imagem: imagens extras (ângulos) chegam ao backend em params['imagePaths']
ls.set_backend(data, "triposr")
seen_mv = {}
def gen_mv(backend_name, task, prompt, image_path, out_path, progress=None, params=None):
    seen_mv["params"] = params or {}
    Path(out_path).write_bytes(b"GLB" * 10)
with mock.patch.object(ls.genbackends, "generate", side_effect=gen_mv):
    j = ls.new_job("image_to_3d", prompt="x")
    j["params"]["_imageDataUrl"] = IMG
    j["params"]["_imageDataUrls"] = [IMG, IMG]  # 2 ângulos extras
    j["params"]["_backend"] = "triposr"
    store.put(j); ls.run_generate(store, j)
check("multi-imagem: frontal + 2 extras chegam como imagePaths",
      len(seen_mv.get("params", {}).get("imagePaths", [])) == 3)

# hunyuan-mini-mv está no catálogo e no dispatcher
check("backend multi-view registrado",
      "hunyuan-mini-mv" in ls.genbackends._BACKENDS
      and ls.genbackends.BACKEND_CATALOG.get("hunyuan-mini-mv", {}).get("multiview") is True)

# regressão: rigging aceita GLB de fallback quando não há .vrm
class GlbFallbackPopen:
    def __init__(self, cmd, **k):
        self.returncode = 0
        out = cmd[cmd.index("--out") + 1]
        Path(Path(out).with_suffix(".glb")).write_bytes(b"GLB" * 40)  # só .glb, sem .vrm
        self.stdout = iter(["[rig] fallback\n", "RIG_OUTPUT: model.glb\n"])
    def wait(self): return 0
src3 = data / "src3.glb"; src3.write_bytes(b"X" * 30)
with mock.patch.object(ls.subprocess, "Popen", lambda cmd, **k: GlbFallbackPopen(cmd, **k)), \
     mock.patch.object(ls.rigmod, "find_blender", return_value="blender"), \
     mock.patch.object(ls.rigmod, "find_template", return_value=""):
    j = ls.new_job("rigging", prompt=str(src3)); store.put(j); ls.run_rig(store, j, str(src3))
jj = store.get(j["id"])
check("rig aceita GLB de fallback", jj["status"] == "succeeded" and jj["outputs"].get("glbUrl", "").endswith("model.glb"))

# pontos de criatura: recusa pedido inválido, pede as referências uma vez, e sem a rede não quebra
fp = lambda **k: client.post("/api/local/face-points", json={"images": [IMG], "key": "t1", **k}).status_code
with mock.patch.object(ls.facepoints, "weights", return_value=None):
    check("face-points sem a rede -> 503", fp() == 503)
with mock.patch.object(ls.facepoints, "weights", return_value="x"), \
     mock.patch.object(ls.facepoints, "find", side_effect=lambda i, r, c: c.write_bytes(b"z") and [{}]):
    check("face-points: chave não vira caminho", fp(key="../x") == 400 and fp(images=[]) == 400)
    check("face-points: pede as referências só na primeira vez", (fp(), fp(refs=[{}]), fp()) == (409, 200, 200))

# rede que acha o rosto: carregada uma vez por personagem e devolvida antes de gerar
with mock.patch.object(ls.facepoints, "_network", side_effect=lambda p: object()) as load, \
     mock.patch.dict(sys.modules, {"torch": mock.MagicMock()}):
    one = ls.facepoints._loaded("x"); same = ls.facepoints._loaded("x") is one
    ls.facepoints.release(); ls.facepoints._loaded("x"); ls.facepoints.release()
    check("face-points: rede fica entre pedidos e sai ao liberar", same and load.call_count == 2 and ls.facepoints._net is None)

# cabeça de ave: só a figura conta, e não o fundo em volta
try:
    import base64, io  # noqa: E401
    import numpy as np
    from PIL import Image
except ImportError:
    np = None
if np is not None:
    fpm = ls.facepoints
    pic, buf = np.full((fpm.SIDE, fpm.SIDE, 3), 130, "uint8"), io.BytesIO()
    pic[140:420, 140:420] = 30
    Image.fromarray(pic).save(buf, "PNG")
    shot = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
    way = np.frombuffer(base64.b64decode("".join(fpm.BIRD)), "int8").astype("float32")
    way /= np.linalg.norm(way)
    inside = fpm._figure(shot).reshape(fpm.GRID, fpm.GRID, 1)
    seen = [look["bird"] for look in fpm._looks(np.stack([np.where(inside, way, -way), np.where(inside, -way, way)]), [shot, shot])]
    check("face-points: ave pela figura, e não pelo fundo", way.size == 1536 and seen[0] > 0.6 > seen[1])
    # a espécie ensinada com desenhos só acrescenta: reconhece o dragão de desenho e nunca baixa a nota do realista
    def looks(w):
        w = np.frombuffer(base64.b64decode("".join(w)), "int8").astype("float32")
        return fpm._looks(np.broadcast_to(w / np.linalg.norm(w), (1, fpm.GRID, fpm.GRID, w.size)), [shot])[0]
    toon, real = [{n: looks(w) for n, (w, _, _) in known.items()} for known in (fpm.TOON, fpm.TRAITS)]
    with mock.patch.object(fpm, "TOON", {}):
        before = {n: looks(w) for n, (w, _, _) in fpm.TRAITS.items()}
    check("face-points: figura de desenho ganha a espécie dela", all(max(toon[n], key=toon[n].get) == n and toon[n][n] > 0.5 for n in fpm.TOON))
    check("face-points: e nenhuma marca de antes perde nota", all(real[n][m] >= before[n][m] for n in before for m in before[n]) and set(real["feline"]) == set(before["feline"]))

# download: cai no meio, segue de onde parou, e arquivo cortado nunca fica com o nome final
from http.server import BaseHTTPRequestHandler, HTTPServer  # noqa: E402
BODY, asked = bytes(range(256)) * 4000, []
class Flaky(BaseHTTPRequestHandler):
    def do_GET(self):
        asked.append(self.headers.get("Range"))
        if self.path == "/404":
            return self.send_error(404)
        ranged = self.path == "/range" and asked[-1]
        rest = BODY[int(asked[-1][6:-1]):] if ranged else BODY
        self.send_response(206 if ranged else 200)
        self.send_header("Content-Length", str(len(rest)))
        self.end_headers()
        self.wfile.write(rest if len(asked) > 1 and self.path != "/never" else rest[:300_000])
    def log_message(self, *a): pass
web = HTTPServer(("127.0.0.1", 0), Flaky)
threading.Thread(target=web.serve_forever, daemon=True).start()
def fetch(path):
    asked.clear()
    out = data / ("dl" + path[1:])
    with mock.patch.object(ls.time, "sleep"):
        try: ls._download(f"http://127.0.0.1:{web.server_port}{path}", out)
        except Exception as e: return out, e  # noqa: E701
    return out, None
out, err = fetch("/range")
check("download: segue de onde parou", err is None and out.read_bytes() == BODY and asked == [None, "bytes=300000-"])
out, err = fetch("/plain")
check("download: servidor sem retomada começa de novo", err is None and out.read_bytes() == BODY)
out, err = fetch("/never")
check("download: cortado sempre dá erro claro e não deixa arquivo", isinstance(err, RuntimeError) and not out.exists() and len(asked) == 5)
out, err = fetch("/404")
check("download: endereço que não existe não fica tentando", err is not None and len(asked) == 1)
web.shutdown()

print("\nRESULT:", "ALL PASS" if all(OK) else "SOME FAILED", f"({sum(OK)}/{len(OK)})")
sys.exit(0 if all(OK) else 1)
