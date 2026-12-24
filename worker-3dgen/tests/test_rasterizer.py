"""Confere o rasterizador em PyTorch contra uma cópia direta, em laços, do rasterizer.cpp do
Hunyuan3D-2 (caminho de CPU). Roda sem GPU: `python worker-3dgen/tests/test_rasterizer.py`."""
import math
import os
import sys

import numpy as np
import torch

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import torch_rasterizer as tr  # noqa: E402

MAXINT = 2147483647


def area2(a, b, c):
    return np.float32((c[0] - a[0]) * (b[1] - a[1]) - (b[0] - a[0]) * (c[1] - a[1]))


def bary(a, b, c, p):
    area = area2(a, b, c)
    if area == 0:
        return None
    beta = np.float32(area2(a, p, c) / area)
    gamma = np.float32(area2(a, b, p) / area)
    return np.float32(1.0) - beta - gamma, beta, gamma


def reference(V, F, width, height):
    V = V.astype(np.float32)
    s = np.stack([(V[:, 0] / V[:, 3] * 0.5 + 0.5) * (width - 1) + 0.5,
                  (0.5 + 0.5 * V[:, 1] / V[:, 3]) * (height - 1) + 0.5,
                  V[:, 2] / V[:, 3] * 0.49999 + 0.5], axis=1).astype(np.float32)
    empty = MAXINT * MAXINT + (MAXINT - 1)
    z = np.full(height * width, empty, dtype=np.int64)
    for i, (i0, i1, i2) in enumerate(F):
        a, b, c = s[i0], s[i1], s[i2]
        xs, ys = (a[0], b[0], c[0]), (a[1], b[1], c[1])
        for px in range(int(min(xs)), int(math.ceil(max(xs) + 1))):
            if px < 0 or px >= width:
                continue
            for py in range(int(min(ys)), int(math.ceil(max(ys) + 1))):
                if py < 0 or py >= height:
                    continue
                r = bary(a, b, c, (np.float32(px + 0.5), np.float32(py + 0.5)))
                if r is None or not all(0.0 <= v <= 1.0 for v in r):
                    continue
                depth = np.float32(r[0] * a[2] + r[1] * b[2] + r[2] * c[2])
                token = int(depth * (2 << 17)) * MAXINT + (i + 1)
                z[py * width + px] = min(z[py * width + px], token)
    find = np.where(z == empty, 0, z % MAXINT).astype(np.int32)
    out = np.zeros((height * width, 3), dtype=np.float32)
    for pix in np.nonzero(find)[0]:
        i0, i1, i2 = F[find[pix] - 1]
        r = bary(s[i0], s[i1], s[i2], (np.float32(pix % width + 0.5), np.float32(pix // width + 0.5)))
        v = np.array([r[0] / V[i0, 3], r[1] / V[i1, 3], r[2] / V[i2, 3]], dtype=np.float32)
        out[pix] = v / v.sum()
    return find.reshape(height, width), out.reshape(height, width, 3)


def scene(seed, faces, big):
    """Triângulos em perspectiva: muitos pequenos e alguns enormes (cobrem vários tamanhos de lote)."""
    rng = np.random.default_rng(seed)
    centers = rng.uniform(-1.1, 1.1, (faces, 1, 3))
    size = np.where(rng.random((faces, 1, 1)) < big, 1.2, 0.12)
    xyz = centers + rng.uniform(-1, 1, (faces, 3, 3)) * size
    w = rng.uniform(1.0, 3.0, (faces, 3, 1))
    V = np.concatenate([xyz * w, w], axis=2).reshape(-1, 4).astype(np.float32)
    return V, np.arange(faces * 3, dtype=np.int32).reshape(-1, 3)


def check(name, ok, detail=""):
    print(("PASS" if ok else "FAIL"), "-", name, detail)
    return ok


def main():
    good = True
    for seed, faces, big, (w, h) in ((1, 300, 0.05, (96, 80)), (2, 60, 0.5, (64, 64)), (3, 800, 0.0, (128, 128))):
        V, F = scene(seed, faces, big)
        ref_f, ref_b = reference(V, F, w, h)
        got_f, got_b = tr.rasterize(torch.from_numpy(V)[None], torch.from_numpy(F), (h, w))
        got_f, got_b = got_f.numpy(), got_b.numpy()
        same = got_f == ref_f
        frac = same.mean()
        covered = (ref_f > 0).mean()
        good &= check(f"faces iguais (cena {seed})", frac >= 0.999, f"{frac:.5f}, cobertura {covered:.2f}")
        diff = np.abs(got_b - ref_b)[same].max() if same.any() else 0.0
        good &= check(f"baricêntricas iguais (cena {seed})", diff < 2e-3, f"maior diferença {diff:.2e}")
        good &= check(f"sem NaN (cena {seed})", bool(np.isfinite(got_b).all()))

    # Vazio, triângulo degenerado e triângulo fora da tela não podem quebrar nem pintar nada.
    V = torch.tensor([[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1], [5, 5, 0, 1], [6, 5, 0, 1], [5, 6, 0, 1]], dtype=torch.float32)
    f, b = tr.rasterize(V[None], torch.tensor([[0, 1, 2], [3, 4, 5]], dtype=torch.int32), (16, 16))
    good &= check("degenerado e fora da tela não pintam", int(f.abs().sum()) == 0 and bool(torch.isfinite(b).all()))

    # interpolate: cor constante por vértice volta igual onde há face.
    V, F = scene(4, 50, 0.3)
    f, b = tr.rasterize(torch.from_numpy(V)[None], torch.from_numpy(F), (48, 48))
    col = torch.ones((1, V.shape[0], 3)) * 0.25
    out = tr.interpolate(col, f, b, torch.from_numpy(F))
    good &= check("interpolate devolve a cor constante", bool(torch.allclose(out[0][f > 0], torch.tensor(0.25), atol=1e-4)))

    print("\nRESULT:", "ALL PASS" if good else "FAILED")
    sys.exit(0 if good else 1)


if __name__ == "__main__":
    main()
