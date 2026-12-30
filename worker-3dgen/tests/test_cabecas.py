"""As cabeças ensinadas vão no instalador e servem para a rede. Rode: python tests/test_cabecas.py"""
import json, sys
from pathlib import Path

import numpy as np

AQUI = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AQUI))
import face_points

NOMES = set("012345")  # a ordem de NAMES em face_points.py
vec, name, yaw = face_points._heads()
pacote = json.loads((AQUI.parent / "desktop" / "package.json").read_text(encoding="utf-8"))
leva = next(r["filter"] for r in pacote["build"]["extraResources"] if r["to"] == "engine/worker-3dgen")
OK = []
def check(n, c): print(("PASS" if c else "FAIL"), "-", n); OK.append(bool(c))

check("um nome e um giro por vetor", len(vec) == len(name) == len(yaw) > 0)
check("vetor do tamanho da rede (1536), de comprimento 1", vec.shape[1] == 1536 and abs(np.linalg.norm(vec, axis=1) - 1).max() < 0.1)
check("só marcas que o leitor conhece, e todas elas", set(map(str, name)) == NOMES)
check("o instalador leva o arquivo", "*.npz" in leva)
raise SystemExit(0 if all(OK) else 1)
