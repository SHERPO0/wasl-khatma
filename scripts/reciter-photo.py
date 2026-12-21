#!/usr/bin/env python3
"""Reciter photo in the «wasl player» look: the Figma photo node (cover-cropped circle, warm bottom gradient,
0.8 px #dad8cd ring) passed through a port of the design's «Bloom» shader (same maths as its WGSL: luminance
threshold with knee, circular spotlight mask, separable gaussian passes at half and quarter resolution, tinted glow
composite and vignette), rendered at 2x like a Figma export.

  python3 -I scripts/reciter-photo.py IN OUT [--cx 0.5 --cy 0.45 --zoom 1.0] [--gray]
"""
import argparse
import numpy as np
import cv2

P = dict(intensity=8, tint=(1, 1, 1, 0.8), vignetteStrength=80, vignetteSoftness=40, softness=80, threshold=4,
         origin=(50, 50, 40))
S = 560  # 280 px node at 2x
RS = 2.0  # renderScale


def node(img, cx, cy, zoom, gray):
    h, w = img.shape[:2]
    side = min(w, h) / zoom
    x0 = int(np.clip(cx * w - side / 2, 0, w - side)); y0 = int(np.clip(cy * h - side / 2, 0, h - side))
    crop = img[y0:y0 + int(side), x0:x0 + int(side)]
    base = cv2.resize(crop, (S, S), interpolation=cv2.INTER_LANCZOS4).astype(np.float32) / 255.0
    if gray:
        g = cv2.cvtColor(base, cv2.COLOR_BGR2GRAY)
        base = np.dstack([g, g, g])
    # bottom gradient: #3d2426 at 80% → transparent at 40.285% of the height (from the bottom)
    yy = np.linspace(1, 0, S)[:, None]  # 1 at top … 0 at bottom
    a = np.clip((1 - yy - (1 - 0.40285)) / 0.40285, 0, 1) * 0.8  # rises from 0 (at 59.7% down) to 0.8 at the bottom
    col = np.array([0x26, 0x24, 0x3d], np.float32) / 255.0  # BGR of #3d2426
    base = base * (1 - a[..., None]) + col * a[..., None]
    # circle + ring
    Y, X = np.mgrid[0:S, 0:S].astype(np.float32)
    r = np.hypot(X - (S - 1) / 2, Y - (S - 1) / 2)
    R = S / 2
    alpha = np.clip(R - r, 0, 1)
    ring = np.clip(1 - np.abs(r - (R - 0.8)) / 0.8, 0, 1)
    ringc = np.array([0xcd, 0xd8, 0xda], np.float32) / 255.0
    base = base * (1 - ring[..., None]) + ringc * ring[..., None]
    return base * alpha[..., None], alpha


def gblur(img, sx, sy):
    k = lambda s: max(3, int(s * 3) * 2 + 1)
    out = img
    if sy > 0: out = cv2.GaussianBlur(out, (1, k(sy)), sigmaX=0.001, sigmaY=sy)
    if sx > 0: out = cv2.GaussianBlur(out, (k(sx), 1), sigmaX=sx, sigmaY=0.001)
    return out


def bloom(rgb):
    p = P
    thr = 0.85 - (p['threshold'] / 100) * 0.75
    inten = (p['intensity'] / 100) * 3.0
    radius = 5.0 + (p['softness'] / 100) * 55.0
    ox, oy, orad = p['origin'][0] / 100, p['origin'][1] / 100, p['origin'][2] / 100
    lum = rgb[..., 2] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 0] * 0.0722
    t = np.clip((lum - thr) / 0.05, 0, 1); bright = t * t * (3 - 2 * t)
    v = (np.arange(S) + 0.5) / S
    U, V = np.meshgrid(v, v)
    dist = np.hypot(U - ox, V - oy)
    m0, m1 = orad * 0.9, orad
    tm = np.clip((dist - m0) / (m1 - m0), 0, 1); mask = 1 - tm * tm * (3 - 2 * tm)
    ext = rgb * (bright * mask)[..., None]
    sig = lambda rad: max(rad * 0.5, 0.001) * RS  # shader: sigma = radius/2 texels of the pass, step × renderScale
    half = cv2.resize(ext, (S // 2, S // 2), interpolation=cv2.INTER_AREA)
    half0 = gblur(half, 0, sig(radius / 2))                       # pass 0 (y, r/2)
    q = cv2.resize(half0, (S // 4, S // 4), interpolation=cv2.INTER_AREA)
    q = gblur(gblur(q, 0, sig(radius / 4)), 0, sig(radius))       # passes 1–2 (y)
    q = gblur(q, sig(radius), 0)                                   # pass 3 (x)
    h1 = gblur(gblur(half0, 0, sig(radius)), sig(radius), 0)       # passes 4–5
    glow = cv2.resize(h1, (S, S)) * 0.6 + cv2.resize(q, (S, S)) * 0.4
    tr, tg, tb, ta = p['tint']
    tint = np.array([tb, tg, tr], np.float32)
    g = (glow * (1 - ta) + glow * tint * ta) * inten
    comp = np.clip(rgb + g, 0, 1)
    soft = p['vignetteSoftness'] / 100
    power = 1 + (1 - soft) * 4
    d = (np.hypot(U - 0.5, V - 0.5) * 1.41421356) ** power
    vig = 1 - np.clip(d * (p['vignetteStrength'] / 100), 0, 1)
    return comp * vig[..., None]


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('inp'); ap.add_argument('out')
    ap.add_argument('--cx', type=float, default=0.5); ap.add_argument('--cy', type=float, default=0.5)
    ap.add_argument('--zoom', type=float, default=1.0); ap.add_argument('--gray', action='store_true')
    a = ap.parse_args()
    img = cv2.imread(a.inp, cv2.IMREAD_COLOR)
    rgb, alpha = node(img, a.cx, a.cy, a.zoom, a.gray)
    out = bloom(rgb)
    bgra = np.dstack([np.clip(out * 255, 0, 255), alpha * 255]).astype(np.uint8)
    cv2.imwrite(a.out, bgra)
    print('wrote', a.out)
