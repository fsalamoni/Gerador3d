"""
Gerador3D — Motor LOCAL (engine do app de desktop).

Um único processo que substitui TODA a nuvem para a versão offline:
  - Serve a SPA (frontend/dist-local) em /
  - Guarda os jobs num arquivo local (jobs.json) — sem Firestore
  - Salva os modelos em disco e os serve em /files — sem Firebase Storage
  - Faz rigging (Blender) e geração 3D (modelos open-source) localmente,
    reaproveitando worker-rigging/ e worker-3dgen/ — sem Cloud Functions,
    sem túnel, sem colar URL.

A API local (REST simples) é consumida pelo build do frontend feito com
VITE_LOCAL=true (ver frontend/src/lib/local-api.ts).

Rode:  python local_server.py [--port 8765] [--data-dir <pasta>]
"""

import os
import sys
import json
import time
import uuid
import base64
import re
import shutil
import argparse
import threading
import subprocess
import importlib.util
from pathlib import Path

import requests
from fastapi import FastAPI, UploadFile, File, HTTPException, Body, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

# Logs em UTF-8 sempre (no Windows o codec padrão cp1252 não encoda "→", "ç"...,
# o que quebrava prints com UnicodeEncodeError). errors="replace" nunca levanta.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(os.environ.get("GR3D_ENGINE_ROOT") or Path(__file__).resolve().parent.parent)
RIG_DIR = ROOT / "worker-rigging"
GEN_DIR = ROOT / "worker-3dgen"
DIST = ROOT / "frontend" / "dist-local"                 # build local da SPA


def _repos_dir() -> Path:
    """Onde os repositórios de modelo (TripoSR/Hunyuan) são extraídos. No app
    empacotado, GR3D_GEN_REPOS aponta para uma pasta GRAVÁVEL (%APPDATA%); em dev,
    cai para GEN_DIR (ao lado do código)."""
    env = os.environ.get("GR3D_GEN_REPOS")
    return Path(env) if env else GEN_DIR


def _setup_writable_env(data_dir: Path) -> None:
    """Direciona TODA instalação Python para uma pasta GRAVÁVEL e PERSISTENTE em
    %APPDATA% (data_dir), em vez do Python embutido em resources/ (somente-leitura
    em Program Files → 'Instalar Geração 3D' falhava para usuário comum; e era
    apagado a cada atualização → exigia reinstalar). Centralizado via PIP_TARGET:
      - pip install (qualquer chamada, subprocess) grava em data_dir/pylibs;
      - PYTHONPATH garante que subprocessos python (selftest/rembg) importem de lá;
      - sys.path do processo do motor importa de lá em tempo de execução;
      - GR3D_GEN_REPOS: repositórios de modelo extraídos numa pasta gravável.
    Retrocompatível: o que já estava instalado em resources continua no sys.path
    padrão; só instalações NOVAS passam a ir para pylibs.
    """
    pylibs = data_dir / "pylibs"
    repos = data_dir / "repos"
    for d in (pylibs, repos):
        try:
            d.mkdir(parents=True, exist_ok=True)
        except Exception:
            pass
    if str(pylibs) not in sys.path:
        sys.path.insert(0, str(pylibs))
    os.environ["PIP_TARGET"] = str(pylibs)          # todo pip install → pylibs
    # Bibliotecas da cor do Hunyuan (diffusers/transformers novos), separadas das do TripoSR.
    os.environ["GERADOR3D_TEXLIBS"] = str(data_dir / "pylibs-textura")
    prev = os.environ.get("PYTHONPATH", "")
    parts = [str(pylibs)] + ([prev] if prev else [])
    os.environ["PYTHONPATH"] = os.pathsep.join(parts)  # subprocessos importam de pylibs
    os.environ.setdefault("GR3D_GEN_REPOS", str(repos))


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# Reaproveita o código já testado dos workers.
rigmod = _load("gr3d_rigmain", RIG_DIR / "main.py")     # find_blender / template / _extract_error
genbackends = _load("gr3d_genbackends", GEN_DIR / "backends.py")
facepoints = _load("gr3d_facepoints", GEN_DIR / "face_points.py")

GEN_BACKEND = os.environ.get("GEN_BACKEND", "triposr")


# ──────────────────────────────────────────────────────────────────────────────
# Store local de jobs (jobs.json) + assets em disco
# ──────────────────────────────────────────────────────────────────────────────

class Store:
    def __init__(self, data_dir: Path):
        self.dir = data_dir
        self.assets = data_dir / "assets"
        self.assets.mkdir(parents=True, exist_ok=True)
        self.file = data_dir / "jobs.json"
        self.lock = threading.Lock()
        self.jobs = {}
        if self.file.exists():
            try:
                for j in json.loads(self.file.read_text("utf-8")):
                    self.jobs[j["id"]] = j
            except Exception:
                self.jobs = {}
        # Lixeira: o que foi excluído há mais de 30 dias sai de vez, aqui, ao abrir o app.
        limit = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() - TRASH_DAYS * 86400))
        old = [j["id"] for j in self.jobs.values() if j.get("deleted_at") and j["deleted_at"] < limit]
        for jid in old:
            self.jobs.pop(jid)
            if re.fullmatch(r"\w+", jid):  # id vazio ou ".." (arquivo estragado) apagaria a biblioteca inteira
                shutil.rmtree(self.assets / jid, ignore_errors=True)
        if old:
            self._persist()

    def _persist(self):
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(list(self.jobs.values()), ensure_ascii=False), "utf-8")
        for wait in (.05, .1, .2, .4, .8, 0):
            try:
                tmp.replace(self.file)
                return
            except PermissionError:  # Windows: antivírus ou backup com o arquivo aberto derrubava a geração
                if not wait:
                    raise
                time.sleep(wait)

    def list(self, trash=False):
        with self.lock:
            jobs = [j for j in self.jobs.values() if bool(j.get("deleted_at")) == trash]
            return sorted(jobs, key=lambda j: j.get("deleted_at" if trash else "created_at", ""), reverse=True)

    def get(self, jid):
        with self.lock:
            return self.jobs.get(jid)

    def put(self, job):
        with self.lock:
            self.jobs[job["id"]] = job
            self._persist()

    def update(self, jid, **patch):
        with self.lock:
            j = self.jobs.get(jid)
            if not j:
                return None
            j.update(patch)
            j["updated_at"] = _now()
            self._persist()
            return j

    def delete(self, jid):
        """Excluir manda para a lixeira: o registro e os arquivos ficam TRASH_DAYS dias."""
        with self.lock:
            j = self.jobs.get(jid)
            if j and not j.get("deleted_at"):
                j["deleted_at"] = _now()
                self._persist()

    def restore(self, jid):
        with self.lock:
            j = self.jobs.get(jid)
            if not j:
                return None
            j.pop("deleted_at", None)
            self._persist()
            return j


TRASH_DAYS = 30


def _now():
    return time.strftime("%Y-%m-%dT%H:%M:%S")


CAPABILITY = {
    "text_to_3d": "text-to-3d",
    "image_to_3d": "image-to-3d",
    "rigging": "rigging",
    "upload": "upload",
}


def new_job(task_key, prompt="", has_image=False, model_id="local"):
    jid = f"local_{uuid.uuid4().hex[:12]}"
    return {
        "id": jid,
        "uid": "local",
        "task": CAPABILITY.get(task_key, task_key),
        "providerId": "local",
        "modelId": model_id,
        "status": "pending",
        "progress": 0,
        "params": {"prompt": prompt, "hasImage": has_image, "taskKey": task_key},
        "outputs": {},
        "error": None,
        "created_at": _now(),
        "updated_at": _now(),
    }


# ──────────────────────────────────────────────────────────────────────────────
# Processamento (rigging via Blender, geração via backends open-source)
# ──────────────────────────────────────────────────────────────────────────────

def _decode_data_url(data_url: str, dest: Path) -> bool:
    if not data_url:
        return False
    payload = data_url.split(",", 1)[1] if "," in data_url else data_url
    try:
        dest.write_bytes(base64.b64decode(payload))
        return dest.stat().st_size > 0
    except Exception:
        return False


def run_generate(store: Store, job):
    jid = job["id"]
    job_dir = store.assets / jid
    job_dir.mkdir(parents=True, exist_ok=True)
    out = job_dir / "model.glb"
    image_path = job_dir / "input.png"
    task = job["params"]["taskKey"]
    prompt = job["params"].get("prompt", "")
    img = job["params"].pop("_imageDataUrl", "")
    extra_imgs = job["params"].pop("_imageDataUrls", []) or []
    extra_sides = job["params"].pop("_imageSides", []) or []
    gen_params = job["params"].pop("_genParams", {}) or {}
    explicit = job["params"].pop("_backend", "")  # escolha explícita do pedido (ou "")
    backend = explicit or current_backend(store.dir)
    # Qualidade primeiro: só quando o backend NÃO foi escolhido explicitamente neste
    # pedido (ex.: config antiga salva em TripoSR), promove para o Hunyuan3D-2mini se
    # instalado (geometria muito melhor). Uma escolha explícita de TripoSR é
    # respeitada. TripoSR continua de fallback. Desative com GR3D_NO_AUTO_HUNYUAN=1.
    if (not explicit and backend == "triposr" and _hunyuan_installed()
            and os.environ.get("GR3D_NO_AUTO_HUNYUAN") != "1"):
        print("[engine] padrao TripoSR -> Hunyuan3D-2mini (melhor qualidade; TripoSR de fallback).", flush=True)
        backend = "hunyuan-mini"

    store.update(jid, status="in_progress", progress=5)
    try:
        # Auto-reparo do ambiente de geração (transformers/hf_hub/numpy), caso
        # tenha sido instalado por uma versão antiga e ficado inconsistente.
        ensure_generation_env(store.dir)
        have_img = _decode_data_url(img, image_path)
        # Imagens extras (ângulos) para backends multi-view. A 1ª (frontal) é a
        # principal usada pelos backends de imagem única (TripoSR/Hunyuan-mini).
        image_paths = [str(image_path)] if have_img else []
        image_sides = ["front"]  # paralelo a image_paths; só vale com a frontal
        for i, durl in enumerate(extra_imgs):
            p = job_dir / f"input_{i + 1}.png"
            if _decode_data_url(durl, p):
                image_paths.append(str(p))
                image_sides.append(extra_sides[i] if i < len(extra_sides) else "")
        if task == "image_to_3d" and not have_img:
            raise ValueError("image_to_3d requer uma imagem.")
        if task == "text_to_3d" and not prompt.strip():
            raise ValueError("text_to_3d requer um prompt.")
        prog = lambda p, _m="": store.update(jid, progress=max(5, min(95, int(p))))
        if len(image_paths) > 1:
            gen_params = {**gen_params, "imagePaths": image_paths}  # multi-view
            if have_img and any(extra_sides):  # foto das costas por cima da pintura
                gen_params["imageSides"] = image_sides
        gen_kwargs = dict(
            task=task, prompt=prompt,
            image_path=str(image_path) if have_img else "", out_path=str(out),
            progress=prog, params=gen_params,
        )
        # Um job de geração por vez (evita disputa de GPU/_MODELS entre requests).
        with _GEN_LOCK:
          facepoints.release()  # a rede que acha o rosto pode ter ficado na placa
          try:
            aviso = genbackends.generate(backend_name=backend, **gen_kwargs)
            if aviso:
                store.update(jid, warning=aviso)
          except Exception as e:  # noqa: BLE001
            # Rede de segurança: QUALQUER falha de um backend que não seja o
            # TripoSR (não instalado, módulo compilado que não carrega, ou GPU
            # sem VRAM → "CUDA out of memory") cai para o TripoSR, que roda em
            # praticamente qualquer GPU. Assim o usuário sempre recebe um modelo,
            # mesmo quando o backend "premium" não roda na máquina dele.
            if backend == "triposr":
                raise
            fallback, motivo = _why_fallback(e)
            print(f"[engine] backend '{backend}' {fallback} ({type(e).__name__}): {e}; usando TripoSR.", flush=True)
            store.update(jid, fallback=fallback, warning=f"Este resultado saiu com qualidade bem menor. {motivo}")
            # Só troca a seleção em definitivo quando o backend realmente não
            # está instalado. Falhas de runtime (ex.: falta de VRAM) podem ser
            # transitórias — outro app pode ter liberado a GPU depois —, então
            # preservamos a escolha do usuário e só usamos o TripoSR neste job.
            if fallback == "missing":
                set_backend(store.dir, "triposr")
            store.update(jid, progress=10)
            genbackends.generate(backend_name="triposr", **gen_kwargs)
        if not out.exists() or out.stat().st_size == 0:
            raise RuntimeError("O backend não gerou o .glb.")
        store.update(jid, status="succeeded", progress=100,
                     outputs={"glbUrl": f"/files/{jid}/model.glb"})
    except Exception as e:  # noqa: BLE001
        store.update(jid, status="failed", error=str(e)[:500])
    finally:
        try:
            for p in [image_path, *[job_dir / f"input_{i + 1}.png" for i in range(len(extra_imgs))]]:
                if p.exists():
                    p.unlink()
        except Exception:
            pass


def _why_fallback(e: Exception) -> tuple[str, str]:
    """Por que a alta qualidade não rodou: (tipo para a tela, frase para o usuário)."""
    if isinstance(e, ImportError):
        return "missing", "O gerador de alta qualidade não está instalado. Instale em Configuração e gere de novo."
    text = f"{type(e).__name__} {e}".lower()
    if "outofmemory" in text or "out of memory" in text or "não coube" in text:
        return "memory", "Faltou memória na placa de vídeo. Feche jogos e outros programas pesados e tente de novo."
    return "error", f"O gerador de alta qualidade falhou. Detalhe: {str(e)[:200]}"


def _resolve_source(store: Store, source_url: str, dest: Path) -> bool:
    """Resolve a malha de origem do rigging (path /files, URL http, ou caminho)."""
    if not source_url:
        return False
    if source_url.startswith("/files/"):
        src = store.assets / source_url[len("/files/"):]
        if src.exists():
            shutil.copyfile(src, dest)
            return True
        return False
    if source_url.startswith("http://") or source_url.startswith("https://"):
        r = requests.get(source_url, timeout=120)
        r.raise_for_status()
        dest.write_bytes(r.content)
        return dest.stat().st_size > 0
    p = Path(source_url)
    if p.exists():
        shutil.copyfile(p, dest)
        return True
    return False


def run_rig(store: Store, job, source_url: str):
    jid = job["id"]
    job_dir = store.assets / jid
    job_dir.mkdir(parents=True, exist_ok=True)
    src = job_dir / "source.glb"
    out = job_dir / "model.vrm"

    store.update(jid, status="in_progress", progress=5)
    try:
        if not _resolve_source(store, source_url, src):
            raise ValueError("Não consegui obter o modelo de origem para o rigging.")
        store.update(jid, progress=30)

        blender = resolve_blender(store.dir) or rigmod.find_blender()
        template = rigmod.find_template()
        cmd = [blender, "-b", "-P", str(rigmod.RIG_SCRIPT), "--",
               "--in", str(src), "--out", str(out)]
        if template:
            cmd += ["--template", template]

        # Usa os scripts (VRM Add-on) provisionados, se houver.
        env = dict(os.environ)
        env["PYTHONUTF8"] = "1"           # rig_script imprime PT acentuado
        env["PYTHONIOENCODING"] = "utf-8"
        cfg = store.dir / "engine_config.json"
        if cfg.exists():
            try:
                bus = json.loads(cfg.read_text("utf-8")).get("blender_user_scripts")
                if bus:
                    env["BLENDER_USER_SCRIPTS"] = bus
            except Exception:
                pass

        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                text=True, errors="replace", bufsize=1, env=env)
        # Watchdog: um Blender travado prenderia este job em 'in_progress' para
        # sempre. Mata após 10 min (rig facial leva segundos a ~2 min).
        rig_timer = threading.Timer(600, lambda: proc.kill() if proc.poll() is None else None)
        rig_timer.daemon = True
        rig_timer.start()
        tail = []
        try:
            for raw in proc.stdout:
                line = raw.rstrip()
                tail.append(line)
                if len(tail) > 200:
                    tail.pop(0)
                if "PROGRESS:" in line:
                    try:
                        pct = int(line.split("PROGRESS:", 1)[1].strip().split()[0])
                        store.update(jid, progress=40 + int(max(0, min(100, pct)) * 0.55))
                    except Exception:
                        pass
            proc.wait()
        finally:
            rig_timer.cancel()
        combined = "\n".join(tail)
        # O Blender às vezes retorna 0 mesmo com erro no script; então checamos
        # o RIG_ERROR no log independentemente do código de saída.
        rig_err = rigmod._extract_error(combined)
        if rig_err:
            raise RuntimeError(rig_err)
        if proc.returncode != 0:
            raise RuntimeError(f"Blender saiu com código {proc.returncode}. "
                               f"Log: ...{combined[-400:]}")

        # Saída: VRM (ideal) OU GLB de fallback (quando o VRM addon falha).
        out_glb = job_dir / "model.glb"
        if out.exists() and out.stat().st_size > 0:
            outputs = {"vrmUrl": f"/files/{jid}/model.vrm"}
        elif out_glb.exists() and out_glb.stat().st_size > 0:
            outputs = {"glbUrl": f"/files/{jid}/model.glb"}  # riggado, sem VRM
        else:
            raise RuntimeError("Blender terminou mas não gerou o arquivo. "
                               f"Log: ...{combined[-400:]}")
        store.update(jid, status="succeeded", progress=100, outputs=outputs)
    except Exception as e:  # noqa: BLE001
        store.update(jid, status="failed", error=str(e)[:500])
    finally:
        try:
            if src.exists():
                src.unlink()
        except Exception:
            pass


# ──────────────────────────────────────────────────────────────────────────────
# Diagnóstico + provisionamento (instalar dependências POR DENTRO do app)
# ──────────────────────────────────────────────────────────────────────────────

import importlib.util  # noqa: E402
import zipfile  # noqa: E402
import http.client  # noqa: E402
import urllib.error  # noqa: E402
import urllib.request  # noqa: E402

PROVISION = {"active": False, "target": None, "progress": 0,
             "done": False, "ok": False, "error": None, "log": []}
_PLOCK = threading.Lock()
_CUDA_CACHE = {"checked": False, "value": None}
_DEPS_HEALED = {"done": False}
_HEAL_LOCK = threading.Lock()
# Serializa TODA mutação de ambiente via pip (auto-reparo + provisionamentos), para
# dois `pip install` não corromperem o site-packages ao rodar concorrentes.
_INSTALL_LOCK = threading.RLock()
# Serializa a GERAÇÃO: dois jobs concorrentes disputariam a GPU e o cache _MODELS
# (OOM / modelo carregado em duplicidade). Um de cada vez.
_GEN_LOCK = threading.Lock()

TRIPOSR_ZIP = "https://github.com/VAST-AI-Research/TripoSR/archive/refs/heads/main.zip"
HUNYUAN_ZIP = "https://github.com/Tencent-Hunyuan/Hunyuan3D-2/archive/refs/heads/main.zip"
# cu128 = wheels do PyTorch com kernels para GPUs novas (RTX 50xx / Blackwell,
# sm_120) ALÉM das antigas (Ampere/Ada). O cu121 não tinha sm_120 → nas 50xx dava
# "no kernel image is available". Override por TORCH_CUDA_INDEX se precisar.
CUDA_INDEX = os.environ.get("TORCH_CUDA_INDEX", "https://download.pytorch.org/whl/cu128")


def _plog(line):
    line = str(line).rstrip()
    with _PLOCK:
        PROVISION["log"].append(line)
        if len(PROVISION["log"]) > 400:
            PROVISION["log"] = PROVISION["log"][-400:]
    try:
        print(f"[provision] {line}", flush=True)
    except Exception:
        pass  # nunca deixa o log derrubar a instalação


def _pset(**kw):
    with _PLOCK:
        if PROVISION.get("chain"):  # no meio da cadeia, o fim de um passo não é o fim da instalação
            kw = {k: v for k, v in kw.items() if k not in ("active", "done")}
        PROVISION.update(kw)


def _run(cmd, cwd=None, env=None, timeout=7200):
    """Roda um comando transmitindo o stdout para o log. Um watchdog mata o
    processo se ele travar (a iteração de stdout bloqueia até o filho fechar o
    pipe — sem o watchdog, um download/pip travado prenderia o provisionamento
    para sempre). Default: 2 h por etapa (30 min cortava internet abaixo de ~11 Mbps)."""
    _plog("$ " + " ".join(str(c) for c in cmd))
    proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, errors="replace", bufsize=1)
    timer = None
    if timeout:
        timer = threading.Timer(timeout, lambda: proc.kill() if proc.poll() is None else None)
        timer.daemon = True
        timer.start()
    try:
        for raw in proc.stdout:
            _plog(raw)
        proc.wait()
    finally:
        if timer:
            timer.cancel()
    if proc.returncode != 0:
        raise RuntimeError("A instalação parou ou demorou demais. Confira a internet e clique de novo "
                           f"para tentar outra vez. (código {proc.returncode}: {Path(str(cmd[0])).name})")


# Espaço livre mínimo (GB) para começar cada passo, com os modelos; medido no PC: ~7 e ~18 GB ficam.
NEED_GB = {"generation": 10, "hunyuan": 20, "blender": 2}
# Download de cada passo (GB), para o pedido de permissão.
DOWNLOAD_GB = {"generation": 5, "hunyuan": 18, "blender": 0.4}
WEIGHTS_GB = {"generation": 1.6, "hunyuan": 17.6}
# Modelos de cada passo: repositório, o que baixar e os arquivos grandes que provam que chegou tudo.
WEIGHTS = {
    "generation": [("stabilityai/TripoSR", ["config.yaml", "model.ckpt"], ["model.ckpt"]),
                   ("facebook/dino-vitb16", ["config.json"], [])],
    "hunyuan": [("tencent/Hunyuan3D-2mini", ["hunyuan3d-dit-v2-mini/*", "hunyuan3d-vae-v2-mini-turbo/*"],
                 ["hunyuan3d-dit-v2-mini/model.fp16.safetensors",
                  "hunyuan3d-vae-v2-mini-turbo/model.fp16.safetensors"]),
                ("tencent/Hunyuan3D-2", ["hunyuan3d-delight-v2-0/*", "hunyuan3d-paint-v2-0-turbo/*"],
                 ["hunyuan3d-delight-v2-0/unet/diffusion_pytorch_model.safetensors",
                  "hunyuan3d-paint-v2-0-turbo/unet/diffusion_pytorch_model.bin"])],
}


def _hf_repo(repo: str) -> Path:
    env = os.environ
    hub = env.get("HUGGINGFACE_HUB_CACHE") or os.path.join(
        env.get("HF_HOME") or os.path.join(env.get("XDG_CACHE_HOME") or Path.home() / ".cache", "huggingface"), "hub")
    return Path(hub).expanduser() / ("models--" + repo.replace("/", "--"))


def _weights_ok(target: str) -> bool:
    return all(any(_hf_repo(repo).glob(f"snapshots/*/{f}"))
               for repo, _, files in WEIGHTS.get(target, []) for f in files)


def _repo_gb(repo: str) -> float:
    total = 0
    for f in _hf_repo(repo).rglob("*"):
        try:
            if f.is_file() and not f.is_symlink():
                total += f.stat().st_size
        except OSError:
            pass  # arquivo provisório que acabou de ganhar o nome final
    return total / 2**30


def _fetch_weights(py, target: str, start: int, end: int):
    """Baixa já os modelos: antes ficavam para a primeira criação, que parecia travada por horas.
    O progresso vai de `start` a `end` pelo que já chegou ao disco."""
    if _weights_ok(target):
        return
    _plog("Baixando os modelos (a parte maior; se a internet cair, segue de onde parou)...")
    code = (_SEE_PYLIBS + "import json; from huggingface_hub import snapshot_download\n"
            "for repo, keep, skip in json.loads(sys.argv[1]):\n"
            "    print('baixando', repo, flush=True)\n"
            "    snapshot_download(repo, allow_patterns=keep, ignore_patterns=skip, resume_download=True)\n")
    jobs = json.dumps([[repo, keep, genbackends.REPETIDOS] for repo, keep, _ in WEIGHTS[target]])
    stop = threading.Event()

    def watch():
        while not stop.wait(3):
            got = sum(_repo_gb(repo) for repo, _, _ in WEIGHTS[target])
            _pset(progress=min(end, start + int((end - start) * got / WEIGHTS_GB[target])))

    threading.Thread(target=watch, daemon=True).start()
    try:
        for wait in (5, 30, None):
            try:
                _run([py, "-c", code, jobs], env={**os.environ, "HF_HUB_DISABLE_PROGRESS_BARS": "1"}, timeout=6 * 3600)
                break
            except RuntimeError:
                if wait is None:
                    raise
                _plog(f"o download parou; tentando de novo em {wait} s ...")
                time.sleep(wait)
    finally:
        stop.set()
    if not _weights_ok(target):
        raise RuntimeError("Os modelos não chegaram inteiros. Confira a internet e tente de novo.")


def _free_gb(path) -> float:
    return shutil.disk_usage(path).free / 2**30


def _download(url, dest, label=""):
    """Baixa para `dest`. Conexão que cai: tenta de novo e segue de onde parou, se o servidor deixar.
    O arquivo só ganha o nome final inteiro: antes, um zip cortado no meio passava por pronto."""
    _plog(f"baixando {label or url} ...")
    part = Path(f"{dest}.part")
    part.unlink(missing_ok=True)  # sobra de outro dia pode ser de outra versão do arquivo
    for wait in (2, 5, 15, 30, None):
        have = part.stat().st_size if part.exists() else 0
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={have}-"} if have else {})
            with urllib.request.urlopen(req, timeout=60) as r:
                have = have if r.status == 206 else 0  # sem retomada, começa de novo
                size = r.headers.get("Content-Length")
                with open(part, "ab" if have else "wb") as f:
                    shutil.copyfileobj(r, f)
            if size and part.stat().st_size < have + int(size):
                raise OSError("a conexão caiu no meio")
            os.replace(part, dest)
            return
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code not in (408, 416, 429):
                raise
            if e.code == 416:
                part.unlink(missing_ok=True)
            err = e
        except (OSError, http.client.HTTPException) as e:
            err = e
        if wait is None:
            raise RuntimeError(f"Não consegui baixar {label or url}. Confira a internet e clique de novo. ({err})")
        _plog(f"a conexão caiu; tentando de novo em {wait} s ...")
        time.sleep(wait)


# Troca de versão em pylibs: `pip --target` não substitui pasta existente sem --upgrade, e sem
# --no-deps puxa dependências que já estão lá (torch de CPU, numpy 2).
_PIN = ("--upgrade", "--no-deps")
# Versão que convive com transformers 4.35.0 / huggingface_hub 0.17.3; o hy3dgen precisa dela.
_DIFFUSERS = "diffusers==0.21.4"
# O Python embutido do app ignora PYTHONPATH (python311._pth): subprocessos de verificação
# precisam pôr pylibs no caminho por conta própria, senão acusam falta do que está instalado.
_SEE_PYLIBS = "import os, sys; sys.path[:0] = [p for p in [os.environ.get('PIP_TARGET')] if p]; "


def _pin(py, *pins):
    """Instala em pylibs só os pinos cuja versão importável ainda não é a pedida.

    O motor carrega o numpy de pylibs (o diagnóstico importa o torch) e o Windows não deixa
    apagar .pyd em uso: reinstalar a mesma versão falhava com WinError 5 no meio e deixava o
    numpy pela metade. A versão vem do import, não do registro do pip, para que um pacote
    incompleto conte como faltando."""
    code = (_SEE_PYLIBS + "import importlib\n"
            "for p in sys.argv[1:]:\n"
            "    n, v = p.split('==')\n"
            "    try: ok = importlib.import_module(n).__version__ == v\n"
            "    except Exception: ok = False\n"
            "    print('OK' if ok else 'FALTA', p)\n")
    r = subprocess.run([py, "-c", code, *pins], capture_output=True, text=True,
                       errors="replace", timeout=300)
    falta = [p for p in pins if f"OK {p}" not in r.stdout.splitlines()]
    if falta:
        _run([py, "-m", "pip", "install", "--no-warn-script-location", *_PIN, *falta])


def _hy3dgen_selftest(py, hdir):
    """Import de fumaça do pipeline de forma; levanta se não funcionar."""
    _run([py, "-c", _SEE_PYLIBS + f"sys.path.insert(0, r'''{hdir}'''); "
          "from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline; print('[selftest] hy3dgen OK')"])


def _hy3dgen_ok(py, hdir) -> bool:
    try:
        _hy3dgen_selftest(py, hdir)
        return True
    except Exception:
        return False


def _write_constraints(data_dir: Path) -> Path:
    """Arquivo de constraints do pip que TRAVA o conjunto de versões compatível
    com o TripoSR. O TripoSR exige transformers==4.35.0; este só funciona com
    huggingface_hub 0.17.x e tokenizers 0.14.x (versões novas renomearam APIs e
    quebram o import: 'q_proj', 'split_torch_state_dict_into_shards'). numpy<2
    evita a quebra de ABI do numpy 2.x. Passar este arquivo em TODO `pip install
    -c` impede qualquer instalação (TripoSR/Hunyuan/rembg) de subir essas libs —
    a causa raiz dos erros de geração. (Conjunto resolvido e verificado por import.)"""
    p = data_dir / "gr3d_constraints.txt"
    p.write_text(
        "transformers==4.35.0\n"
        "huggingface_hub==0.17.3\n"
        "tokenizers==0.14.1\n"
        "numpy<2\n",
        "utf-8",
    )
    return p


def _selftest_imports(py, extra_paths=()):
    """Import de fumaça no Python do app. Se o ambiente estiver inconsistente (o
    caso dos bugs de dependência), falha AQUI — na instalação, com o erro real —
    em vez de só na hora de gerar. Levanta em caso de falha."""
    pre = "".join(f"sys.path.insert(0, r'''{p}'''); " for p in extra_paths)
    code = (
        _SEE_PYLIBS + pre +
        "from transformers.generation import utils as _u; "
        "import mcubes, rembg, trimesh, PIL, numpy; "
        "print('[selftest] transformers/mcubes/rembg/trimesh OK; numpy', numpy.__version__)"
    )
    _run([py, "-c", code])


def _deps_chain_ok(py) -> bool:
    """True se a cadeia crítica de imports funciona (transformers↔hf_hub↔numpy)."""
    code = _SEE_PYLIBS + "from transformers.generation import utils; import huggingface_hub, numpy"
    try:
        r = subprocess.run([py, "-c", code], capture_output=True, timeout=180)
        return r.returncode == 0
    except Exception:
        return False


def ensure_generation_env(data_dir: Path, force=False):
    """AUTO-REPARO: se o torch está instalado mas a cadeia de imports está
    quebrada (transformers↔huggingface_hub↔numpy incompatíveis — o erro
    'split_torch_state_dict_into_shards' / 'q_proj'), reinstala o conjunto
    TRAVADO sem o usuário precisar fazer nada. Roda uma vez por processo.

    Isto torna a correção independente de clicar em 'Instalar Geração 3D': o app
    conserta o ambiente sozinho ao iniciar e antes da 1ª geração."""
    if _DEPS_HEALED["done"] and not force:
        return
    # Não reparar enquanto um provisionamento (pip) está em curso — dois `pip`
    # concorrentes corrompem o site-packages. O provision já deixa o ambiente são.
    if PROVISION.get("active"):
        return
    with _HEAL_LOCK:
        if _DEPS_HEALED["done"] and not force:
            return
        py = sys.executable
        if importlib.util.find_spec("torch") is None:
            return  # geração ainda não instalada — a UI orienta a instalar
        if _deps_chain_ok(py):
            _DEPS_HEALED["done"] = True
            return
        try:
            _plog("Reparando dependências de geração (transformers/huggingface_hub/numpy)...")
            cons = _write_constraints(data_dir)
            # Snap-back DETERMINÍSTICO do trio: --force-reinstall --no-deps obriga as
            # versões EXATAS mesmo quando outro backend (ex.: Hunyuan) subiu o
            # transformers para uma versão que exige hf_hub novo — a causa do
            # 'split_torch_state_dict_into_shards'. Sem --no-deps o pip recusava o
            # downgrade por conflito de dependências e o reparo falhava silenciosamente.
            _run([py, "-m", "pip", "install", "--no-warn-script-location",
                  "--upgrade", "--force-reinstall", "--no-deps",
                  "transformers==4.35.0", "huggingface_hub==0.17.3", "tokenizers==0.14.1"])
            _run([py, "-m", "pip", "install", "--no-warn-script-location", *_PIN, "numpy==1.26.4"])
            _run([py, "-m", "pip", "install", "--no-warn-script-location", "-c", str(cons),
                  "safetensors"])
            # Remove módulos possivelmente meio-importados para que o re-import
            # pegue as versões consertadas no mesmo processo.
            for m in list(sys.modules):
                root = m.split(".")[0]
                if root in ("transformers", "huggingface_hub", "tokenizers"):
                    sys.modules.pop(m, None)
            _CUDA_CACHE["checked"] = False
            _CUDA_CACHE["gpu_checked"] = False
            _DEPS_HEALED["done"] = _deps_chain_ok(py)
            _plog("Dependências de geração reparadas com sucesso."
                  if _DEPS_HEALED["done"] else
                  "Reparo parcial. Abra a Configuração e reinstale a criação em 3D no Avançado.")
        except Exception as e:  # noqa: BLE001
            _plog(f"Falha ao reparar dependências: {e}")


def provision_generation(data_dir: Path):
    """Instala PyTorch (CUDA) + TripoSR no Python do app, com um conjunto de
    versões TRAVADO por constraints (evita o inferno de dependências) e um import
    de fumaça ao final. Rodar de novo REPARA um ambiente já quebrado."""
    try:
        py = sys.executable
        cons = _write_constraints(data_dir)

        def pip(*args):
            _run([py, "-m", "pip", "install", "--no-warn-script-location",
                  "-c", str(cons), *args])

        _pset(progress=5)
        _plog("Instalando PyTorch (CUDA). Isto baixa ~2.5 GB, pode demorar...")
        _run([py, "-m", "pip", "install", "--no-warn-script-location",
              "torch", "torchvision", "--index-url", CUDA_INDEX])
        _pset(progress=40)

        # Conjunto compatível com o TripoSR, TRAVADO e verificado por import
        # (transformers 4.35.0 ↔ hf_hub 0.17.3 ↔ tokenizers 0.14.1 ↔ numpy 1.26).
        # Forçá-lo aqui também REPARA um ambiente que tenha sido quebrado por
        # instalações anteriores (hf_hub 1.x / numpy 2.x).
        _plog("Fixando libs compatíveis com o TripoSR (transformers 4.35.0)...")
        # Trio EXATO primeiro (--force-reinstall --no-deps): garante o downgrade
        # mesmo se o Hunyuan já tiver subido o transformers. Depois o resto sob
        # constraints (accelerate pinado p/ não exigir hf_hub novo).
        _pin(py, "transformers==4.35.0", "huggingface_hub==0.17.3", "tokenizers==0.14.1",
             "numpy==1.26.4")
        pip("safetensors", "accelerate==0.25.0")
        _pset(progress=55)

        repos = _repos_dir()
        repos.mkdir(parents=True, exist_ok=True)
        tdir = repos / "TripoSR"
        if not tdir.exists() and (GEN_DIR / "TripoSR").exists():
            tdir = GEN_DIR / "TripoSR"  # já instalado no layout antigo (dev/legado)
        if not tdir.exists():
            _plog("Baixando TripoSR (modelo open-source, MIT)...")
            zpath = data_dir / "triposr.zip"
            _download(TRIPOSR_ZIP, zpath, "TripoSR")
            with zipfile.ZipFile(zpath) as z:
                z.extractall(repos)
            extracted = repos / "TripoSR-main"
            tdir = repos / "TripoSR"
            if extracted.exists():
                extracted.rename(tdir)
            try:
                zpath.unlink()
            except Exception:
                pass
        _pset(progress=68)

        # Deps do TripoSR SEM as libs que quebram o ambiente: torchmcubes (compila
        # C++ — usamos PyMCubes), gradio (app web) e transformers/huggingface-hub/
        # tokenizers (já travadas; a linha 'huggingface-hub' SEM versão do TripoSR
        # puxava a série 1.x e quebrava tudo). O constraints garante o resto.
        req = tdir / "requirements.txt"
        if req.exists():
            drop = ("torchmcubes", "gradio", "transformers",
                    "huggingface-hub", "huggingface_hub", "tokenizers")
            keep = []
            for ln in req.read_text("utf-8").splitlines():
                s = ln.strip()
                if not s or s.startswith("#"):
                    continue
                name = (s.split("==")[0].split(">=")[0].split("<")[0]
                        .split("[")[0].strip().lower())
                if name in drop or "torchmcubes" in s.lower():
                    continue
                keep.append(s)
            filtered = tdir / "requirements.gerador3d.txt"
            filtered.write_text("\n".join(keep), "utf-8")
            _plog("Instalando dependências do TripoSR (travadas por constraints)...")
            pip("-r", str(filtered))
        _plog("Instalando PyMCubes + rembg (marching cubes sem compilar)...")
        pip("PyMCubes", "rembg", "onnxruntime")
        _pset(progress=85)

        # PRÉ-BAIXA o modelo de remoção de fundo (rembg/u2net) agora, numa pasta
        # persistente. Sem isso, o download acontece na 1ª geração e, se falhar, o
        # TripoSR gera um modelo ACHATADO. Aqui temos rede garantida.
        u2 = str(data_dir / "u2net")
        try:
            _plog("Baixando o modelo de remoção de fundo (rembg/u2net, ~170 MB)...")
            _run([py, "-c", _SEE_PYLIBS + "import rembg; rembg.new_session('u2net')"],
                 env={**os.environ, "U2NET_HOME": u2}, timeout=600)
            _plog("Modelo de remoção de fundo pronto.")
        except Exception as e:  # noqa: BLE001
            _plog(f"(aviso: pré-download do rembg falhou — tentaremos na 1ª geração: {str(e)[:120]})")
        _pset(progress=88)

        # diffusers (texto→imagem, p/ text_to_3d) é OPCIONAL e conflita com o set
        # travado (exige hf_hub mais novo). Best-effort: se não der, o image_to_3d
        # (caminho principal) continua 100% funcional.
        try:
            _plog("Tentando libs de texto→3D (opcional)...")
            pip(*_PIN, _DIFFUSERS)
        except Exception as e:  # noqa: BLE001
            _plog(f"(texto→3D opcional indisponível — image→3D não é afetado: {str(e)[:120]})")
        _pset(progress=92)

        _plog("Verificando a instalação (import de fumaça)...")
        _selftest_imports(py, extra_paths=[str(tdir)])
        _pset(progress=94)
        _fetch_weights(py, "generation", 94, 99)

        _CUDA_CACHE["checked"] = False  # re-checa CUDA/GPU depois de instalar o torch
        _CUDA_CACHE["gpu_checked"] = False
        _pset(progress=100, ok=True)
        _plog("Geração 3D instalada e VERIFICADA! Você já pode criar em 3D a partir de uma imagem.")
    except Exception as e:  # noqa: BLE001
        _pset(ok=False, error=str(e)[:500])
        _plog(f"ERRO: {e}")
        _plog("Dica: abra a Configuração e clique em 'Tentar de novo'; ela repara as versões.")
    finally:
        _pset(active=False, done=True)


def _ensure_torch(py, cons):
    """Garante PyTorch (CUDA) + o conjunto de libs TRAVADO compatível com o
    TripoSR (transformers 4.35.0 e amigos), usando o constraints `cons`."""
    if importlib.util.find_spec("torch") is None:
        _plog("Instalando PyTorch (CUDA). Isto baixa ~2.5 GB, pode demorar...")
        _run([py, "-m", "pip", "install", "--no-warn-script-location",
              "torch", "torchvision", "--index-url", CUDA_INDEX])
    # Trio EXATO via --force-reinstall --no-deps (snap-back determinístico), depois
    # o resto sob constraints — igual ao reparo, p/ não ficar skewed após o Hunyuan.
    _pin(py, "transformers==4.35.0", "huggingface_hub==0.17.3", "tokenizers==0.14.1",
         "numpy==1.26.4")
    _run([py, "-m", "pip", "install", "--no-warn-script-location", "-c", str(cons),
          "safetensors", "accelerate==0.25.0"])


def provision_hunyuan(data_dir: Path):
    """Instala o Hunyuan3D-2mini (geometria de alta fidelidade) no Python do app.

    Não compila nada: a cor usa o rasterizador em PyTorch (worker-3dgen/torch_rasterizer.py)
    e bibliotecas próprias em pylibs-textura, num processo separado.
    Baixa também os modelos de forma e de cor (~18 GB).
    """
    try:
        py = sys.executable
        cons = _write_constraints(data_dir)
        _pset(progress=5)
        repos = _repos_dir()
        repos.mkdir(parents=True, exist_ok=True)
        hdir = repos / "Hunyuan3D-2"
        if not (hdir / "hy3dgen").exists() and (GEN_DIR / "Hunyuan3D-2" / "hy3dgen").exists():
            hdir = GEN_DIR / "Hunyuan3D-2"  # layout antigo (dev/legado)
        # Já funciona: não reinstala a forma. `pip --target` não enxerga pylibs e baixaria tudo
        # de novo (inclusive o torch de CPU), deixando registros falsos de versão.
        pronto = (hdir / "hy3dgen").exists() and _hy3dgen_ok(py, hdir)
        if not pronto:
            _ensure_torch(py, cons)
        _pset(progress=8)
        if not (hdir / "hy3dgen").exists():
            _plog("Baixando o repositório Hunyuan3D-2 (código do pipeline)...")
            zpath = data_dir / "hunyuan3d2.zip"
            _download(HUNYUAN_ZIP, zpath, "Hunyuan3D-2")
            with zipfile.ZipFile(zpath) as z:
                z.extractall(repos)
            extracted = repos / "Hunyuan3D-2-main"
            hdir = repos / "Hunyuan3D-2"
            if extracted.exists():
                if hdir.exists():
                    shutil.rmtree(hdir, ignore_errors=True)
                extracted.rename(hdir)
            try:
                zpath.unlink()
            except Exception:
                pass
        _pset(progress=10)

        # Instala as deps do Hunyuan SEM torch/torchvision (já instalados com
        # CUDA), sem o app web (gradio/fastapi/uvicorn), e — CRÍTICO — sem
        # transformers/diffusers/accelerate/huggingface_hub/tokenizers: o Hunyuan
        # os lista sem versão, e deixá-lo instalar subiria o transformers/hf_hub,
        # quebrando o TripoSR (fallback). O constraints (-c) é a trava de
        # segurança final: mesmo que uma dep tente subir essas libs, é impedida.
        req = hdir / "requirements.txt"
        if req.exists() and not pronto:
            drop = ("torch", "torchvision", "gradio", "fastapi", "uvicorn",
                    "transformers", "diffusers", "accelerate",
                    "huggingface-hub", "huggingface_hub", "tokenizers", "numpy")
            keep = []
            for ln in req.read_text("utf-8").splitlines():
                s = ln.strip()
                if not s or s.startswith("#"):
                    continue
                name = (s.split("==")[0].split(">=")[0].split("<")[0]
                        .split("[")[0].strip().lower())
                if name in drop:
                    continue
                keep.append(s)
            filtered = hdir / "requirements.gerador3d.txt"
            filtered.write_text("\n".join(keep), "utf-8")
            _plog("Instalando dependências do Hunyuan3D (travadas por constraints)...")
            _run([py, "-m", "pip", "install", "--no-warn-script-location",
                  "-c", str(cons), "-r", str(filtered)])
        _pset(progress=14)

        # Reafirma o conjunto compatível com o TripoSR. Se um ambiente anterior
        # foi quebrado por uma instalação antiga do Hunyuan, isto o conserta —
        # reinstalar QUALQUER um dos dois deixa a geração funcionando de novo.
        _plog("Garantindo libs compatíveis com o TripoSR (reparo)...")
        _pin(py, "transformers==4.35.0", "huggingface_hub==0.17.3", "tokenizers==0.14.1",
             "numpy==1.26.4", _DIFFUSERS)
        _pset(progress=16)

        # Só diz "instalado" se o pipeline de forma importa de verdade (faltava o diffusers e o
        # app caía para o TripoSR sem avisar).
        _plog("Verificando o Hunyuan3D (import de fumaça)...")
        _hy3dgen_selftest(py, hdir)

        # Cor: o hy3dgen.texgen pede diffusers com LCMScheduler, mais novo que o travado acima.
        # Vai para uma pasta à parte, usada só pelo processo da cor. Conjunto testado no PC do
        # dono em 2026-12-24 (142 MB). Falhar aqui não impede a forma.
        try:
            _plog("Instalando as bibliotecas de cor (pasta separada)...")
            _run([py, "-m", "pip", "install", "--no-warn-script-location", *_PIN,
                  "--target", os.environ["GERADOR3D_TEXLIBS"],
                  "diffusers==0.31.0", "transformers==4.46.3", "huggingface_hub==0.26.5",
                  "tokenizers==0.20.3", "accelerate==1.1.1", "fast-simplification==0.1.9"])
        except Exception as e:  # noqa: BLE001
            _plog(f"Aviso: bibliotecas de cor não instaladas ({e}); a forma funciona sem elas.")
        _pset(progress=18)
        _fetch_weights(py, "hunyuan", 18, 96)
        _pset(progress=96)

        # O backend importa `hy3dgen` via sys.path (não precisa de pip install -e).
        set_backend(data_dir, "hunyuan-mini")
        _pset(progress=100, ok=True)
        _plog("Hunyuan3D-2mini instalado! Selecionado como modelo de geração.")
    except Exception as e:  # noqa: BLE001
        _pset(ok=False, error=str(e)[:500])
        _plog(f"ERRO: {e}")
        _plog("Dica: se faltou VRAM, volte ao TripoSR na tela de Configuração.")
    finally:
        _pset(active=False, done=True)


def provision_blender(data_dir: Path):
    """Baixa o Blender portátil + VRM Add-on + template (fallback; o instalador
    completo já traz o Blender embutido)."""
    try:
        _pset(progress=5)
        idx_url = "https://download.blender.org/release/Blender4.2/"
        _plog("Descobrindo a versão do Blender 4.2 LTS...")
        with urllib.request.urlopen(idx_url, timeout=60) as r:
            html = r.read().decode("utf-8", "replace")
        import re
        cands = sorted(set(re.findall(r'blender-4\.2\.\d+-windows-x64\.zip', html)))
        if not cands:
            raise RuntimeError("não encontrei o zip do Blender no índice oficial.")
        zname = cands[-1]
        bdir = data_dir / "blender"
        bdir.mkdir(parents=True, exist_ok=True)
        zpath = data_dir / zname
        _download(idx_url + zname, zpath, zname)
        _pset(progress=55)
        _plog("Extraindo o Blender...")
        with zipfile.ZipFile(zpath) as z:
            z.extractall(data_dir / "bl_tmp")
        inner = next((p for p in (data_dir / "bl_tmp").iterdir() if p.is_dir()), None)
        for item in inner.iterdir():
            dest = bdir / item.name
            if dest.exists():
                shutil.rmtree(dest, ignore_errors=True) if dest.is_dir() else dest.unlink()
            shutil.move(str(item), str(bdir))
        shutil.rmtree(data_dir / "bl_tmp", ignore_errors=True)
        try:
            zpath.unlink()
        except Exception:
            pass
        blender_exe = bdir / "blender.exe"
        _pset(progress=75)

        scripts = bdir / "gr3d_scripts"
        scripts.mkdir(exist_ok=True)
        env = {**os.environ, "BLENDER_USER_SCRIPTS": str(scripts)}
        _plog("Instalando o VRM Add-on...")
        subprocess.run([str(blender_exe), "-b", "-P", str(RIG_DIR / "install_vrm_addon.py")],
                       env=env, timeout=600)
        _plog("Gerando o template facial...")
        # Grava o template numa pasta GRAVÁVEL (data_dir); RIG_DIR fica em
        # resources/ (somente-leitura no app empacotado). find_template honra
        # RIG_TEMPLATE_PATH, salvo no engine_config para o rig_script usar.
        tmpl_out = data_dir / "template_face.glb"
        subprocess.run([str(blender_exe), "-b", "-P", str(RIG_DIR / "make_template.py"),
                        "--", "--out", str(tmpl_out)], env=env, timeout=600)

        cfg = data_dir / "engine_config.json"
        try:
            cfg_data = json.loads(cfg.read_text("utf-8"))  # guarda o modelo de criação já escolhido
        except Exception:
            cfg_data = {}
        cfg_data.update({"blender": str(blender_exe), "blender_user_scripts": str(scripts)})
        if tmpl_out.exists() and tmpl_out.stat().st_size > 0:
            cfg_data["template"] = str(tmpl_out)
            os.environ["RIG_TEMPLATE_PATH"] = str(tmpl_out)
        cfg.write_text(json.dumps(cfg_data), "utf-8")
        if not rigmod.find_template():
            raise RuntimeError("O Blender foi baixado, mas não conseguiu montar o rosto. Tente de novo.")
        _pset(progress=100, ok=True)
        _plog("Blender provisionado com sucesso! Rigging pronto.")
    except Exception as e:  # noqa: BLE001
        _pset(ok=False, error=str(e)[:500])
        _plog(f"ERRO: {e}")
    finally:
        _pset(active=False, done=True)


def convert_model(data_dir: Path, glb_bytes: bytes, to: str) -> bytes:
    """Converte um GLB para FBX/OBJ usando o Blender embutido (headless)."""
    blender = resolve_blender(data_dir)
    if not blender:
        raise RuntimeError("Blender não encontrado. Instale o rigging em Configuração.")
    import tempfile
    tmp = Path(tempfile.gettempdir())
    stem = tmp / f"gr3d_conv_{uuid.uuid4().hex}"
    inp = stem.with_suffix(".glb")
    out = stem.with_suffix("." + to)
    inp.write_bytes(glb_bytes)
    script = RIG_DIR / "convert_script.py"
    try:
        proc = subprocess.run(
            [blender, "-b", "-P", str(script), "--",
             "--in", str(inp), "--out", str(out), "--fmt", to],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            errors="replace", timeout=300,
        )
        if not out.exists() or out.stat().st_size == 0:
            tail = (proc.stdout or "")[-400:]
            raise RuntimeError(f"Blender não gerou o {to.upper()}. {tail}")
        return out.read_bytes()
    finally:
        for p in (inp, out):
            try:
                if p.exists():
                    p.unlink()
            except Exception:
                pass


def resolve_blender(data_dir: Path):
    cfg = data_dir / "engine_config.json"
    if cfg.exists():
        try:
            p = json.loads(cfg.read_text("utf-8")).get("blender")
            if p and Path(p).exists():
                return p
        except Exception:
            pass
    b = rigmod.find_blender()
    if b and b != "blender" and Path(b).exists():
        return b
    return None


def cuda_available_cached():
    if not _CUDA_CACHE["checked"]:
        _CUDA_CACHE["value"] = genbackends.cuda_available()
        _CUDA_CACHE["checked"] = True
    return _CUDA_CACHE["value"]


def gpu_info_cached():
    """GPU (nome/VRAM/CUDA) com cache — invalida junto com o cache de CUDA, que
    é resetado após instalar o torch."""
    if not _CUDA_CACHE.get("gpu_checked"):
        try:
            _CUDA_CACHE["gpu"] = genbackends.gpu_info()
        except Exception:
            _CUDA_CACHE["gpu"] = {"name": "", "vramGb": 0.0, "cuda": False}
        _CUDA_CACHE["gpu_checked"] = True
    return _CUDA_CACHE["gpu"]


def _hunyuan_installed() -> bool:
    """Hunyuan3D-2mini disponível (repo no diretório gravável OU no antigo, ou
    pacote no ambiente)."""
    return ((_repos_dir() / "Hunyuan3D-2" / "hy3dgen").exists()
            or (GEN_DIR / "Hunyuan3D-2" / "hy3dgen").exists()
            or importlib.util.find_spec("hy3dgen") is not None)


def diagnostics(data_dir: Path):
    blender = resolve_blender(data_dir)
    template = rigmod.find_template()
    torch_ok = importlib.util.find_spec("torch") is not None
    diffusers_ok = importlib.util.find_spec("diffusers") is not None
    triposr_ok = ((_repos_dir() / "TripoSR").exists() or (GEN_DIR / "TripoSR").exists()
                  or importlib.util.find_spec("tsr") is not None)
    hunyuan_ok = _hunyuan_installed()
    gpu = gpu_info_cached() if torch_ok else {"name": "", "vramGb": 0.0, "cuda": False}
    recommended = genbackends.recommend_backend(gpu.get("vramGb", 0.0))
    return {
        "rigging": {
            "blender": bool(blender),
            "blenderPath": blender,
            "template": bool(template),
            "ready": bool(blender and template),
        },
        "generation": {
            "torch": torch_ok,
            "diffusers": diffusers_ok,
            "triposr": triposr_ok,
            "hunyuan": hunyuan_ok,
            "cuda": gpu.get("cuda", False),
            "gpu": gpu.get("name", ""),
            "vramGb": gpu.get("vramGb", 0.0),
            "recommendedBackend": recommended,
            "catalog": genbackends.BACKEND_CATALOG,
            "ready": bool(torch_ok and triposr_ok),
        },
        "python": sys.executable,
        "backend": current_backend(data_dir),
    }


# ──────────────────────────────────────────────────────────────────────────────
# Configuração com um botão: olha o PC, monta o plano e instala em cadeia
# ──────────────────────────────────────────────────────────────────────────────

def _nvidia():
    """Placa NVIDIA pelo driver (nvidia-smi), que responde antes de baixar qualquer coisa."""
    exe = shutil.which("nvidia-smi") or r"C:\Windows\System32\nvidia-smi.exe"
    for extra in (",compute_cap", ""):  # driver antigo não conhece compute_cap e recusa a pergunta toda
        try:
            r = subprocess.run([exe, "--query-gpu=name,memory.total,driver_version" + extra,
                                "--format=csv,noheader,nounits"], capture_output=True, text=True, errors="replace",
                               timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            found = []
            for line in r.stdout.splitlines() if r.returncode == 0 else []:
                name, mem, driver, *cap = [c.strip() for c in line.split(",")]
                found.append({"name": name, "vramGb": round(float(mem) / 1024, 1), "driver": driver,
                              "cap": float(cap[0]) if cap else 0.0})
            if found:
                return max(found, key=lambda g: g["vramGb"])
        except Exception:
            pass
    return None


def _display_cards():
    """Nomes das placas de vídeo no Windows, de qualquer marca."""
    names = []
    try:
        import winreg
        base = r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}"
        for i in range(16):
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, f"{base}\\{i:04d}") as k:
                    names.append(str(winreg.QueryValueEx(k, "DriverDesc")[0]))
            except OSError:
                pass
    except ImportError:
        pass
    return list(dict.fromkeys(names))


def _setup_state(data_dir: Path) -> dict:
    try:
        return dict(json.loads((data_dir / "setup.json").read_text("utf-8"))["failed"])
    except Exception:
        return {}


def _setup_mark(data_dir: Path, step: str, error):
    """Guarda a falha em disco: metade instalada parece pronta, e o aviso tem de sobreviver a fechar o app."""
    failed = _setup_state(data_dir)
    failed.pop(step, None)
    if error:
        failed[step] = error
    (data_dir / "setup.json").write_text(json.dumps({"failed": failed}), "utf-8")


def _gpu_problem(gpu, cards):
    """Por que este PC não cria em 3D; None se cria. O segundo valor diz se o driver resolve."""
    if not gpu:
        nv = next((c for c in cards if "nvidia" in c.lower()), None)
        if nv:
            return f"A placa {nv} está no PC, mas o driver da NVIDIA não respondeu. Instale o driver atual e verifique de novo.", True
        seen = f" Encontrei: {', '.join(cards)}." if cards else ""
        return ("A criação em 3D precisa de uma placa de vídeo NVIDIA, e não encontrei nenhuma neste PC." + seen +
                " Você ainda pode inserir um 3D pronto na Biblioteca e usar na câmera."), False
    if gpu["cap"] and gpu["cap"] < 7.5:
        return (f"A {gpu['name']} é de uma geração que a biblioteca de criação não atende mais. "
                "Funciona da GTX 16 e da RTX 20 em diante."), False
    if gpu["vramGb"] < 5.5:
        return f"A {gpu['name']} tem {gpu['vramGb']:g} GB de memória, e a criação em 3D precisa de pelo menos 6 GB.", False
    if int(gpu["driver"].split(".")[0] or 0) < 528:
        return f"O driver da NVIDIA ({gpu['driver']}) é antigo demais. Instale o driver atual e verifique de novo.", True
    return None, False


def setup_info(data_dir: Path) -> dict:
    """O que o PC tem e o destino de cada parte: installed, install, blocked ou later."""
    d = diagnostics(data_dir)
    gpu, cards, free, failed = _nvidia(), _display_cards(), _free_gb(data_dir), _setup_state(data_dir)
    problem, driver = _gpu_problem(gpu, cards)
    ready = {"blender": d["rigging"]["ready"], "generation": d["generation"]["ready"], "hunyuan": d["generation"]["hunyuan"]}
    items, left = [], free
    for step in ("blender", "generation", "hunyuan"):
        it = {"id": step, "state": "install", "reason": "", "error": failed.get(step), "driver": False, "yours": False,
              "downloadGb": DOWNLOAD_GB[step], "needGb": NEED_GB[step]}
        items.append(it)
        if ready[step] and not it["error"] and _weights_ok(step):
            it["state"] = "installed"
            continue
        why = None
        if step != "blender" and problem:
            why, it["driver"], it["yours"] = problem, driver, driver
        elif step == "hunyuan" and gpu["vramGb"] < 7.5:
            why = (f"Sua placa tem {gpu['vramGb']:g} GB de memória, e esta parte precisa de 8 GB. "
                   "A criação em 3D funciona sem ela, com forma e cor mais simples.")
        elif step == "hunyuan" and items[1]["state"] == "blocked":
            why = "Vem depois da criação em 3D, que ainda não pode ser instalada."
        elif left < NEED_GB[step]:
            it["yours"] = True
            why = (f"Falta espaço em disco: esta parte precisa de {NEED_GB[step]} GB livres, e sobram {max(left, 0):.0f} GB"
                   f"{' depois do resto' if left < free else ''}. Libere espaço e verifique de novo.")
        if why:
            it.update(state="blocked", reason=why)
            continue
        left -= NEED_GB[step]
        if step == "hunyuan" and items[1]["error"]:
            it["reason"] = "Vem depois da criação em 3D, que falhou."
        elif ready[step] and not it["error"]:
            it["reason"] = "O programa já está instalado; faltam os modelos que ele usa."
    texto = any(_hf_repo("stabilityai/stable-diffusion-xl-base-1.0").glob("snapshots/*/unet/*.safetensors"))
    if texto or items[1]["state"] != "blocked":
        items.append({"id": "text", "state": "installed" if texto else "later", "error": None, "driver": False, "yours": False,
                      "downloadGb": 14, "needGb": 14,
                      "reason": "" if texto else "Baixa sozinho (uns 14 GB) na primeira vez que você criar a partir de "
                                                 "um texto. Criar a partir de imagem não precisa disto."})
    return {"gpu": gpu, "cards": cards, "freeGb": round(free, 1), "items": items}


def run_setup(data_dir: Path, steps):
    """Instala os passos em sequência. Espera um reparo em curso: dois `pip` juntos corrompem tudo."""
    errors = []
    try:
        with _HEAL_LOCK:
            for i, step in enumerate(steps):
                _setup_mark(data_dir, step, "A instalação foi interrompida no meio: o app ou o PC foi desligado.")
                with _PLOCK:
                    PROVISION.update(chain=True, target=step, step=i + 1, steps=len(steps), progress=0, ok=False, error=None)
                try:
                    if _free_gb(data_dir) < NEED_GB[step]:
                        raise RuntimeError(f"Falta espaço em disco: esta parte precisa de {NEED_GB[step]} GB livres.")
                    {"blender": provision_blender, "generation": provision_generation,
                     "hunyuan": provision_hunyuan}[step](data_dir)
                except Exception as e:  # noqa: BLE001
                    _pset(ok=False, error=str(e)[:500])
                error = None if PROVISION["ok"] else PROVISION["error"] or "A instalação parou sem dizer o motivo."
                _setup_mark(data_dir, step, error)
                importlib.invalidate_caches()
                if error:
                    errors.append(error)
                    if step != "blender":  # o rosto não trava a criação; a alta qualidade depende dela
                        break
    except Exception as e:  # noqa: BLE001 — disco cheio não pode deixar a tela presa em "instalando"
        errors.append(str(e)[:500])
    with _PLOCK:
        PROVISION.update(chain=False, active=False, done=True, ok=not errors, error=errors[0] if errors else None)


# ──────────────────────────────────────────────────────────────────────────────
# App
# ──────────────────────────────────────────────────────────────────────────────

class GenBody(BaseModel):
    task: str
    prompt: str = ""
    imageDataUrl: str = ""
    imageDataUrls: list[str] = []  # ângulos extras (multi-view); a 1ª é a frontal
    imageSides: list[str] = []  # lado de cada extra ("back", "left", "right"), na mesma ordem
    backend: str = ""          # vazio = backend padrão (config/env)
    mcResolution: int = 0      # 0 = padrão; qualidade da malha (256/384/512)
    foregroundRatio: float = 0.0
    removeBg: bool = True
    seed: int = -1
    texture: bool = False      # textura PBR na geração (Hunyuan3D-Paint; exige GPU+módulos)


class ProvisionBody(BaseModel):
    target: str  # 'setup' (tudo o que o PC aguenta) | 'generation' | 'hunyuan' | 'blender'


class ConfigBody(BaseModel):
    backend: str


def current_backend(data_dir: Path) -> str:
    cfg = data_dir / "engine_config.json"
    if cfg.exists():
        try:
            b = json.loads(cfg.read_text("utf-8")).get("backend")
            if b:
                return b
        except Exception:
            pass
    # Sem escolha salva: usa o MELHOR backend já instalado (Hunyuan3D-2mini gera
    # geometria muito superior ao TripoSR). TripoSR continua como fallback.
    if _hunyuan_installed():
        return "hunyuan-mini"
    return GEN_BACKEND


def set_backend(data_dir: Path, backend: str):
    cfg = data_dir / "engine_config.json"
    data = {}
    if cfg.exists():
        try:
            data = json.loads(cfg.read_text("utf-8"))
        except Exception:
            data = {}
    data["backend"] = backend
    cfg.write_text(json.dumps(data), "utf-8")


class RigBody(BaseModel):
    sourceUrl: str = ""


class FacePointsBody(BaseModel):
    images: list[str]
    # Vistas das criaturas de fábrica com os pontos conhecidos; `key` diz de qual versão delas.
    key: str
    refs: list[dict] = []


def create_app(data_dir: Path) -> FastAPI:
    store = Store(data_dir)
    app = FastAPI(title="Gerador3D Local Engine")

    # A porta é fixa, logo previsível: sem isto, qualquer site aberto no navegador
    # poderia mandar uploads para cá, ou alcançar a API por DNS rebinding.
    @app.middleware("http")
    async def only_this_app(request: Request, call_next):
        host = request.headers.get("host", "")
        origin = request.headers.get("origin")
        if host.rsplit(":", 1)[0] not in ("127.0.0.1", "localhost") or (
                origin and origin != f"http://{host}"):
            return JSONResponse({"detail": "origem não permitida"}, status_code=403)
        return await call_next(request)

    # Instala/persiste pacotes Python e repositórios de modelo numa pasta GRAVÁVEL
    # (%APPDATA%), não no resources/ somente-leitura. Resolve "instalar falha em
    # Program Files" e "reinstalar após atualizar".
    _setup_writable_env(data_dir)
    # Se um template facial foi provisionado numa pasta gravável, honra-o (RIG_DIR
    # é somente-leitura no app empacotado).
    try:
        _cfg = data_dir / "engine_config.json"
        if _cfg.exists():
            _t = json.loads(_cfg.read_text("utf-8")).get("template")
            if _t and Path(_t).exists():
                os.environ.setdefault("RIG_TEMPLATE_PATH", _t)
    except Exception:
        pass
    # Cache do modelo de remoção de fundo (rembg/u2net) numa pasta PERSISTENTE
    # (APPDATA), reaproveitada entre atualizações. Sem remoção de fundo o TripoSR
    # gera modelos achatados — então isso é essencial para a qualidade.
    os.environ.setdefault("U2NET_HOME", str(data_dir / "u2net"))

    def spawn(fn, *args):
        threading.Thread(target=fn, args=args, daemon=True).start()

    # Auto-reparo proativo: se a geração já foi instalada mas o ambiente está
    # quebrado, conserta em segundo plano assim que o app sobe — antes mesmo de o
    # usuário clicar em Gerar.
    spawn(ensure_generation_env, data_dir)

    @app.get("/api/local/health")
    def health():
        return {"status": "ok", "backend": GEN_BACKEND,
                "blender": rigmod.find_blender(),
                "template": rigmod.find_template() or None}

    @app.get("/api/local/diagnostics")
    def diag():
        return diagnostics(data_dir)

    @app.get("/api/local/setup")
    def setup():
        return setup_info(data_dir)

    @app.post("/api/local/provision")
    def provision(body: ProvisionBody):
        if PROVISION["active"]:
            raise HTTPException(409, "Já existe uma instalação em andamento.")
        target = body.target
        if target != "setup" and target not in NEED_GB:
            raise HTTPException(400, "target inválido (use 'setup', 'generation', 'hunyuan' ou 'blender').")
        steps = ([i["id"] for i in setup_info(data_dir)["items"] if i["state"] == "install"]
                 if target == "setup" else [target])
        if not steps:
            raise HTTPException(409, "Não há nada para instalar neste PC.")
        free = _free_gb(data_dir)
        if target != "setup" and free < NEED_GB[target]:
            raise HTTPException(507, f"Falta espaço em disco: há {free:.0f} GB livres e esta instalação "
                                     f"precisa de uns {NEED_GB[target]} GB. Libere espaço e clique de novo.")
        with _PLOCK:
            if PROVISION["active"]:
                raise HTTPException(409, "Já existe uma instalação em andamento.")
            PROVISION.update({"active": True, "target": steps[0], "progress": 0, "step": 1, "steps": len(steps),
                              "done": False, "ok": False, "error": None, "log": []})
        spawn(run_setup, data_dir, steps)
        return {"ok": True, "target": target}

    @app.get("/api/local/provision/status")
    def provision_status():
        with _PLOCK:
            return dict(PROVISION)

    @app.post("/api/local/generate")
    def generate(body: GenBody):
        job = new_job(body.task, prompt=body.prompt, has_image=bool(body.imageDataUrl))
        params = {"removeBg": body.removeBg}
        if body.mcResolution:
            params["mcResolution"] = int(body.mcResolution)
        if body.foregroundRatio:
            params["foregroundRatio"] = float(body.foregroundRatio)
        if body.seed is not None and body.seed >= 0:
            params["seed"] = int(body.seed)
        if body.texture:
            params["texture"] = True
        job["params"]["_imageDataUrl"] = body.imageDataUrl  # transiente
        job["params"]["_imageDataUrls"] = body.imageDataUrls or []  # ângulos extras
        job["params"]["_imageSides"] = body.imageSides or []
        job["params"]["_genParams"] = params
        # Guarda a escolha BRUTA: "" = sem escolha explícita (resolve no run_generate,
        # que pode promover TripoSR->Hunyuan). Não pré-resolver aqui.
        job["params"]["_backend"] = body.backend or ""
        store.put(job)
        spawn(run_generate, store, job)
        return {"jobId": job["id"]}

    @app.get("/api/local/config")
    def get_config():
        return {"backend": current_backend(data_dir), "backends": list(genbackends._BACKENDS)}

    @app.post("/api/local/config")
    def post_config(body: ConfigBody):
        set_backend(data_dir, body.backend)
        return {"ok": True, "backend": body.backend}

    @app.post("/api/local/convert")
    def convert(to: str = "fbx", body: bytes = Body(..., media_type="application/octet-stream")):
        """Converte o GLB enviado (corpo bruto) para FBX/OBJ via Blender."""
        if to not in ("fbx", "obj"):
            raise HTTPException(status_code=400, detail="formato não suportado (use fbx ou obj)")
        if not body:
            raise HTTPException(status_code=400, detail="GLB vazio")
        try:
            data = convert_model(data_dir, body, to)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=500, detail=str(e)[:300])
        return Response(content=data, media_type="application/octet-stream")

    @app.post("/api/local/face-points")
    def face_points(body: FacePointsBody):
        """Olhos e boca de uma criatura em vistas dela. 409 = mande `refs` junto; 503 = sem a rede neste PC."""
        if not re.fullmatch(r"[a-z0-9-]{1,40}", body.key) or not 0 < len(body.images) <= 32 or len(body.refs) > 64:
            raise HTTPException(status_code=400, detail="pedido inválido")
        cache = data_dir / f"face-refs-{body.key}.npz"
        try:
            if not facepoints.weights():
                raise HTTPException(status_code=503, detail="rede de visão não instalada")
            if not body.refs and not cache.exists():
                raise HTTPException(status_code=409, detail="faltam as referências")
            return {"views": facepoints.find(body.images, body.refs, cache)}
        except HTTPException:
            raise
        except Exception as e:  # noqa: BLE001
            raise HTTPException(status_code=503, detail=str(e)[:300])

    @app.post("/api/local/rig")
    def rig(body: RigBody):
        job = new_job("rigging", prompt=body.sourceUrl)
        store.put(job)
        spawn(run_rig, store, job, body.sourceUrl)
        return {"jobId": job["id"]}

    @app.post("/api/local/upload")
    async def upload(file: UploadFile = File(...)):
        fname = file.filename or "model"  # filename pode ser None (parte sem nome)
        is_vrm = fname.lower().endswith(".vrm")
        task = "upload"
        job = new_job(task, prompt=f"Upload: {fname}")
        job_dir = store.assets / job["id"]
        job_dir.mkdir(parents=True, exist_ok=True)
        name = "model.vrm" if is_vrm else "model.glb"
        (job_dir / name).write_bytes(await file.read())
        job["status"] = "succeeded"
        job["progress"] = 100
        url = f"/files/{job['id']}/{name}"
        job["outputs"] = {"vrmUrl": url} if is_vrm else {"glbUrl": url}
        store.put(job)
        return job

    @app.get("/api/local/jobs")
    def jobs():
        return store.list()

    @app.get("/api/local/jobs/{jid}")
    def job_get(jid: str):
        j = store.get(jid)
        if not j or j.get("deleted_at"):  # na lixeira: para as telas, não existe
            raise HTTPException(404, "Job not found")
        return j

    # Receita do avatar (rosto, intensidade, partes, cores), ao lado do modelo. É por
    # aqui que o OBS, que é outro navegador, recebe o que foi montado no Studio.
    @app.get("/api/local/jobs/{jid}/recipe")
    def recipe_get(jid: str):
        f = store.assets / jid / "recipe.json"
        if not store.get(jid) or not f.exists():
            return None
        try:
            return json.loads(f.read_text("utf-8"))
        except ValueError:
            return None

    @app.put("/api/local/jobs/{jid}/recipe")
    def recipe_put(jid: str, recipe: dict = Body(...)):
        if not store.get(jid):
            raise HTTPException(404, "Job not found")
        text = json.dumps(recipe)
        if len(text) > 1_500_000:  # a imagem de fundo enviada vai dentro (até 900 mil letras, ver parseLive)
            raise HTTPException(413, "receita grande demais")
        f = store.assets / jid / "recipe.json"
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(".tmp")
        tmp.write_text(text, "utf-8")
        tmp.replace(f)  # troca atômica: o OBS nunca lê pela metade
        return {"ok": True}

    # Nome dado pelo usuário na biblioteca (o texto do pedido fica como estava).
    @app.put("/api/local/jobs/{jid}/name")
    def job_rename(jid: str, body: dict = Body(...)):
        name = str(body.get("name") or "").strip()[:80]
        if not name:
            raise HTTPException(422, "nome vazio")
        if not store.update(jid, name=name):
            raise HTTPException(404, "Job not found")
        return {"ok": True}

    @app.delete("/api/local/jobs/{jid}")
    def job_delete(jid: str):
        store.delete(jid)
        return {"ok": True}

    # Lixeira: o que foi excluído nos últimos 30 dias, e a volta.
    @app.get("/api/local/trash")
    def trash_list():
        return store.list(trash=True)

    @app.post("/api/local/jobs/{jid}/restore")
    def job_restore(jid: str):
        if not store.restore(jid):
            raise HTTPException(404, "Job not found")
        return {"ok": True}

    # Assets (modelos gerados) em /files
    app.mount("/files", StaticFiles(directory=str(store.assets)), name="files")

    # SPA (catch-all, depois das rotas de API)
    if DIST.exists():
        index = DIST / "index.html"

        @app.get("/{full_path:path}")
        def spa(full_path: str):
            target = DIST / full_path
            if full_path and target.is_file():
                return FileResponse(str(target))
            return FileResponse(str(index))
    else:
        @app.get("/")
        def no_dist():
            return JSONResponse(
                {"error": "frontend/dist-local não encontrado. Rode o build local "
                          "(VITE_LOCAL=true vite build --outDir dist-local)."},
                status_code=500)

    return app


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=int(os.environ.get("GR3D_PORT", "8765")))
    ap.add_argument("--data-dir", default=os.environ.get("GR3D_DATA", ""))
    args = ap.parse_args()

    data_dir = Path(args.data_dir) if args.data_dir else _default_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    print(f"[engine] dados em {data_dir} | backend={GEN_BACKEND} | porta {args.port}")

    import uvicorn
    uvicorn.run(create_app(data_dir), host="127.0.0.1", port=args.port)


def _default_data_dir() -> Path:
    if os.name == "nt":
        base = os.environ.get("APPDATA", str(Path.home()))
    elif sys.platform == "darwin":
        base = str(Path.home() / "Library" / "Application Support")
    else:
        base = os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))
    return Path(base) / "Gerador3D"


if __name__ == "__main__":
    main()
