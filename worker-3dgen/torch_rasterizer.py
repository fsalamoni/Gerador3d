"""Rasterizador em PyTorch puro, no lugar do `custom_rasterizer` compilado do Hunyuan3D-2.

A textura do Hunyuan3D-2 (hy3dgen.texgen) só usa duas funções desse módulo: `rasterize` e
`interpolate`. O original é uma extensão C++/CUDA que exige CUDA Toolkit e compilador no PC do
usuário (no Windows, o que impedia a textura de instalar com um clique). Este arquivo refaz as duas
com operações de tensor, na mesma convenção do original (rasterizer.cpp / rasterizer_gpu.cu,
Tencent Hunyuan3D-2): mesmas coordenadas de tela, mesmo teste de cobertura no centro do pixel, mesmo
desempate por profundidade quantizada e índice da face, mesma correção de perspectiva.

Roda na placa ou no processador, conforme o tensor de entrada. É mais lento que o original; a
medida no PC do dono fica registrada em docs quando for feita.
"""
import sys
import types

import torch

_MAXINT = 2147483647
_EMPTY = _MAXINT * _MAXINT + (_MAXINT - 1)
_BUDGET = 4_000_000  # pixels candidatos por lote (memória)


def _area2(a, b, c):
    return (c[..., 0] - a[..., 0]) * (b[..., 1] - a[..., 1]) - (b[..., 0] - a[..., 0]) * (c[..., 1] - a[..., 1])


def _bary(a, b, c, p):
    area = _area2(a, b, c)
    safe = torch.where(area == 0, torch.ones_like(area), area)
    beta = _area2(a, p, c) / safe
    gamma = _area2(a, b, p) / safe
    return 1.0 - beta - gamma, beta, gamma, area != 0


def rasterize_image(V, F, D, width, height, occlusion_truncation=1e-6, use_depth_prior=0):
    """V: (N, 4) em coordenadas de recorte; F: (M, 3). Devolve (findices HxW int32, face + 1 ou 0;
    barycentric HxWx3)."""
    if use_depth_prior:
        raise NotImplementedError("rasterizador em torch: profundidade prévia não é usada pela textura")
    dev = V.device
    V = V.float()
    F = F.long()
    w = V[:, 3]
    screen = torch.stack([(V[:, 0] / w * 0.5 + 0.5) * (width - 1) + 0.5,
                          (0.5 + 0.5 * V[:, 1] / w) * (height - 1) + 0.5,
                          V[:, 2] / w * 0.49999 + 0.5], dim=1)
    tri = screen[F]                                   # (M, 3, 3)
    lo = tri[..., :2].amin(dim=1)
    hi = tri[..., :2].amax(dim=1)
    finite = torch.isfinite(tri).all(dim=2).all(dim=1)
    x0 = lo[:, 0].floor().clamp(min=0)
    y0 = lo[:, 1].floor().clamp(min=0)
    x1 = (hi[:, 0].floor() + 1).clamp(max=width - 1)
    y1 = (hi[:, 1].floor() + 1).clamp(max=height - 1)
    live = finite & (x1 >= x0) & (y1 >= y0)
    span = torch.maximum(x1 - x0, y1 - y0) + 1
    zbuf = torch.full((height * width,), _EMPTY, dtype=torch.int64, device=dev)

    size = 2
    while live.any():
        pick = live & (span <= size)
        live = live & ~pick
        ids = pick.nonzero(as_tuple=True)[0]
        step = max(1, _BUDGET // (size * size))
        off = torch.arange(size, device=dev)
        oy, ox = torch.meshgrid(off, off, indexing="ij")
        ox, oy = ox.reshape(1, -1), oy.reshape(1, -1)
        for start in range(0, ids.numel(), step):
            f = ids[start:start + step]
            px = x0[f, None] + ox
            py = y0[f, None] + oy
            p = torch.stack([px + 0.5, py + 0.5], dim=-1)
            a, b, c = (tri[f, k, None, :] for k in range(3))
            al, be, ga, ok = _bary(a, b, c, p)
            inside = (ok & (px <= x1[f, None]) & (py <= y1[f, None])
                      & (al >= 0) & (al <= 1) & (be >= 0) & (be <= 1) & (ga >= 0) & (ga <= 1))
            depth = al * a[..., 2] + be * b[..., 2] + ga * c[..., 2]
            token = (depth * (2 << 17)).to(torch.int64) * _MAXINT + (f[:, None] + 1)
            pix = (py * width + px).long()
            zbuf.scatter_reduce_(0, pix[inside], token[inside], reduce="amin")
        size *= 2

    hit = zbuf != _EMPTY
    findices = torch.where(hit, zbuf % _MAXINT, torch.zeros_like(zbuf))
    bary = torch.zeros((height * width, 3), dtype=torch.float32, device=dev)
    at = hit.nonzero(as_tuple=True)[0]
    if at.numel():
        f = findices[at] - 1
        p = torch.stack([(at % width).float() + 0.5, torch.div(at, width, rounding_mode="floor").float() + 0.5], dim=-1)
        a, b, c = (tri[f, k] for k in range(3))
        al, be, ga, _ = _bary(a, b, c, p)
        b3 = torch.stack([al, be, ga], dim=-1) / w[F[f]]
        bary[at] = b3 / b3.sum(dim=-1, keepdim=True)
    return findices.to(torch.int32).view(height, width), bary.view(height, width, 3)


def rasterize(pos, tri, resolution, clamp_depth=torch.zeros(0), use_depth_prior=0):
    assert pos.device == tri.device
    return rasterize_image(pos[0], tri, clamp_depth, resolution[1], resolution[0], 1e-6, use_depth_prior)


def interpolate(col, findices, barycentric, tri):
    f = findices - 1 + (findices == 0)
    vcol = col[0, tri.long()[f.long()]]
    result = torch.sum(barycentric.view(*barycentric.shape, 1) * vcol, dim=-2)
    return result.view(1, *result.shape)


def install():
    """Registra este módulo como `custom_rasterizer` quando o compilado não existe."""
    try:
        import custom_rasterizer  # noqa: F401  (compilado: usa o original)
        return False
    except Exception:
        pass
    mod = types.ModuleType("custom_rasterizer")
    mod.rasterize = rasterize
    mod.interpolate = interpolate
    sys.modules["custom_rasterizer"] = mod
    print("[backends] usando o rasterizador em PyTorch (sem compilar custom_rasterizer).", flush=True)
    return True
