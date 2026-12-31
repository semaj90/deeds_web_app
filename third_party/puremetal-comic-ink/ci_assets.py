#!/usr/bin/env python3
"""ci_assets.py - the town of the comic-book demo: its meshes, its inks, its sound word

    python -I ci_assets.py <folder>       writes ci_town.bin, ci_inks.bin and ci_burst.bin there

Edges from the depth of a finished picture: Takafumi Saito and Tokiichiro Takahashi, "Comprehensible Rendering of 3-D Shapes",
1990. Cartoon rendering of 3D scenes: Philippe Decaudin, "Cartoon-Looking Rendering of 3D-Scenes", 1996. This program is an
independent implementation in PureMetal for the Nintendo 64, made from the public description of the ideas.

Everything is made here from rules: no model and no picture is taken from anywhere. The town, the cat and the people are this
demo's own. Needs Python with numpy and Pillow, and Lato-Regular.ttf beside this file.

THE INKS. A surface has no colour here, it has the number of an INK (0 - 31). What an ink looks like in full light, in half shade
and in the dark stands in ci_inks.bin. The program draws the town with the ink's number as red and the light as green; the RSP makes
one byte a pixel of the two: number x 8 + which of the ink's colours.

ci_town.bin, big-endian: the number of meshes (32 bits), 12 bytes of zeros; then for each mesh
    16 bytes: its place in the list MESHES below, vertices, triangles, 0 (32 bits each)
    a vertex, 16 bytes: x y z in 512ths of a unit, the normal x y z of 32,767 (16 bits each), ink, how open to the light (8 bits
      each), 16 bits of 0
    a triangle, 8 bytes: three vertex numbers, 0 (16 bits each)
ci_inks.bin: five palettes of 256 colours of 16 bits, 512 bytes each: day, dusk, night with one colour left; the plain picture's eight steps
    of light; the outlines alone
ci_burst.bin: the sound word in its star, 128 x 64, 16 bits a pixel
"""
import math
import os
import re
import runpy
import struct
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

UNIT = 512.0
SUN = np.array([0.30, 0.70, 0.65])
SUN = SUN / np.linalg.norm(SUN)
AMBIENT = 0.30                              # and 0.70 x the sun: the program's own two numbers

(PAPER, SKY, CLOUD, GROUND, STONE, CREAM, PINK, SAGE, ROOF, SLATE, WOOD, DARKWOOD, GLASS, WATER, LEAF, CAT, BIB, COAT, SKIN, HAT,
 RED, WHITE, IRON, PUMPKIN, PIGEON, BRASS, OCHRE, STROKE, VIOLET, TROUSERS, MELON, INK) = range(32)

# the mesh's place in the program's list (ci_ids.pmi has the same numbers)
MESHES = """ground groundmarks0 groundmarks1 groundmarks2 groundmarks3 cloud0 cloud1 cloud2 cloud3 cloud4 cloud5 cloud6 tower towermarks
house0 house1 house2 house3 house4 house5 house6 house7 house8 house9 house10 house11
near0 near1 near2 near3 near4 near5 near6 near7 near8 near9 near10 near11 far0 far1 far2 far3 far4 far5 far6 far7 far8 far9 far10 far11
fountain stall bench crates tree0 tree1 lamp0 lamp1 lamp2 lamp3 jets0 jets1 jets2 jets3
cart wheel man manleg catbody cathead catleg cattail pigeon wing minute hour balloon shade""".split()
STILL = MESHES[:MESHES.index("cart")]                         # what never moves
EYES = [(x, y, z) for x in (-9.4, 9.4) for y in (.3, 9.4) for z in (-6.7, 11.7)]      # where an eye can be: the program keeps it there


def unit(v):
    v = np.array(v, float)
    return v / (np.linalg.norm(v) or 1.0)


def strip(p):
    """A convex piece's triangles from its top to its foot (a flat one's: from its far edge to its near one). The RDP works row by
    row, and every row of every triangle has a price: a fan from one corner has some twice as many rows as this."""
    k = len(p)
    if k < 5: return [(0, i, i + 1) for i in range(1, k - 1)]
    a = np.array(p)
    h = a[:, 1] if np.ptp(a[:, 1]) > .3 * max(np.ptp(a[:, 0]), np.ptp(a[:, 2])) else a[:, 2]
    top = int(h.argmax())
    l, r, out = (top + 1) % k, (top - 1) % k, []
    left, right = top, top
    while len(out) < k - 2:                                     # down both sides, always the higher one's next corner
        if left == right: out.append((r, top, l)); left, right, l, r = l, r, (l + 1) % k, (r - 1) % k
        elif h[l] >= h[r]: out.append((right, left, l)); left, l = l, (l + 1) % k
        else: out.append((r, right, left)); right, r = r, (r - 1) % k
    return out


class Mesh:
    """Triangles, their corners counter-clockwise from outside. at: a place, and a turn round the upright axis."""

    def __init__(self, name):
        self.name, self.v, self.t = name, [], []
        self.turn, self.place = 0.0, np.zeros(3)

    def at(self, x, y, z, degrees=0.0):
        self.turn, self.place = math.radians(degrees), np.array([x, y, z], float)
        return self

    def _turned(self, p):
        c, s = math.cos(self.turn), math.sin(self.turn)
        return np.array([c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]])

    def part(self, verts, tris):
        """verts: (position, normal, ink, open 0 - 1)"""
        base = len(self.v)
        for p, n, ink, o in verts:
            self.v.append((self._turned(np.array(p, float)) + self.place, unit(self._turned(unit(n))), ink, o))
        for t in tris:
            a, b, c = (np.array(verts[i][0], float) for i in t)
            if np.linalg.norm(np.cross(b - a, c - a)) > 1e-7:
                self.t.append(tuple(base + i for i in t))

    def poly(self, points, ink, o=1.0, normal=None):
        """A flat convex piece."""
        p = [np.array(q, float) for q in points]
        n = normal if normal is not None else np.cross(p[1] - p[0], p[2] - p[0])
        self.part([(q, n, ink, o) for q in p], strip(p))

    def seen(self):
        """Without the faces that look away from every place an eye can be at, and without their corners."""
        p = [np.array(v[0]) for v in self.v]
        keep = [t for t in self.t if any(np.dot(np.cross(p[t[1]] - p[t[0]], p[t[2]] - p[t[0]]), np.array(e) - p[t[0]]) > 0 for e in EYES)]
        used = sorted({i for t in keep for i in t})
        new = {i: k for k, i in enumerate(used)}
        self.v, self.t = [self.v[i] for i in used], [tuple(new[i] for i in t) for t in keep]
        return self

    def quad(self, o, u, v, ink, opened=1.0):
        o, u, v = (np.array(a, float) for a in (o, u, v))
        self.poly([o, o + u, o + u + v, o + v], ink, opened)

    def box(self, x0, y0, z0, x1, y1, z1, ink, faces="tbnsew", o=1.0):
        if "t" in faces: self.quad((x0, y1, z1), (x1 - x0, 0, 0), (0, 0, z0 - z1), ink, o)
        if "b" in faces: self.quad((x0, y0, z0), (x1 - x0, 0, 0), (0, 0, z1 - z0), ink, o)
        if "s" in faces: self.quad((x0, y0, z1), (x1 - x0, 0, 0), (0, y1 - y0, 0), ink, o)
        if "n" in faces: self.quad((x1, y0, z0), (x0 - x1, 0, 0), (0, y1 - y0, 0), ink, o)
        if "e" in faces: self.quad((x1, y0, z1), (0, 0, z0 - z1), (0, y1 - y0, 0), ink, o)
        if "w" in faces: self.quad((x0, y0, z0), (0, 0, z1 - z0), (0, y1 - y0, 0), ink, o)

    def round(self, x, y, z, profile, sides, ink, axis="y", cap=False, foot=False, sx=1.0, sz=1.0, phase=0.0, hard=False, inks=None):
        """A shape turned round an axis through (x, y, z): profile = (radius, height) from the foot up. hard: every ring of
        faces keeps its own slope. inks: one for each side in turn."""
        def turn(p):
            if axis == "y": return p
            if axis == "x": return np.array([p[1], p[2], p[0]])
            return np.array([p[2], p[0], p[1]])                 # "z"

        def ring(k, a):
            q = 2 * math.pi * a / sides + phase
            r, h = profile[k]
            return turn(np.array([math.sin(q) * r * sx, h, math.cos(q) * r * sz])) + np.array([x, y, z])

        def normal(k0, k1, a):
            q = 2 * math.pi * a / sides + phase
            dr, dh = profile[k1][0] - profile[k0][0], profile[k1][1] - profile[k0][1]
            return turn(np.array([math.sin(q) * dh / sx, -dr, math.cos(q) * dh / sz]))
        for k in range(len(profile) - 1):
            lo, hi = (k, k + 1) if hard else (max(k - 1, 0), min(k + 2, len(profile) - 1))
            if inks:
                for a in range(sides):
                    i_ = inks[a % len(inks)]
                    vs = [(ring(k, a), normal(lo, k + 1, a), i_, 1.0), (ring(k, a + 1), normal(lo, k + 1, a + 1), i_, 1.0),
                          (ring(k + 1, a + 1), normal(k, hi, a + 1), i_, 1.0), (ring(k + 1, a), normal(k, hi, a), i_, 1.0)]
                    self.part(vs, [(0, 1, 2), (0, 2, 3)])
                continue
            a0 = 0
            while a0 < sides:
                a1 = min(sides, a0 + 14)
                w = a1 - a0 + 1
                vs = [(ring(k, a), normal(lo, k + 1, a), ink, 1.0) for a in range(a0, a1 + 1)]
                vs += [(ring(k + 1, a), normal(k, hi, a), ink, 1.0) for a in range(a0, a1 + 1)]
                ts = []
                for i in range(w - 1): ts += [(i, i + 1, w + i + 1), (i, w + i + 1, w + i)]
                self.part(vs, ts)
                a0 = a1
        if cap: self.poly([ring(len(profile) - 1, a) for a in range(sides)], ink, normal=turn(np.array([0, 1.0, 0])))
        if foot: self.poly([ring(0, -a) for a in range(sides)], ink, normal=turn(np.array([0, -1.0, 0])))

    def ball(self, x, y, z, r, sides, rings, ink, sx=1.0, sy=1.0, sz=1.0):
        prof = [(max(0.0, r * math.sin(math.pi * k / rings)), -r * sy * math.cos(math.pi * k / rings)) for k in range(rings + 1)]
        self.round(x, y, z, prof, sides, ink, sx=sx, sz=sz)

    def tube(self, points, radii, sides, ink):
        """A limb through points."""
        pts = [np.array(p, float) for p in points]
        rows = []
        for k, p in enumerate(pts):
            d = unit(pts[min(k + 1, len(pts) - 1)] - pts[max(k - 1, 0)])
            a = unit(np.cross(d, [0, 0, 1.0] if abs(d[2]) < 0.8 else [1.0, 0, 0]))
            b = np.cross(d, a)
            rows.append([(p + (a * math.cos(q) + b * math.sin(q)) * radii[k], a * math.cos(q) + b * math.sin(q))
                         for q in (2 * math.pi * i / sides for i in range(sides + 1))])
        w = sides + 1
        for k in range(len(pts) - 1):
            self.part([(p, n, ink, 1.0) for l in (0, 1) for p, n in rows[k + l]],
                      [t for i in range(sides) for t in ((i, i + 1, w + i + 1), (i, w + i + 1, w + i))])


# ---------------------------------------------------------------------- the shadows on the ground

def hull(points):
    p = sorted(set((round(x, 4), round(z, 4)) for x, z in points))

    def half(seq):
        out = []
        for q in seq:
            while len(out) > 1 and (out[-1][0] - out[-2][0]) * (q[1] - out[-2][1]) - (out[-1][1] - out[-2][1]) * (q[0] - out[-2][0]) <= 0:
                out.pop()
            out.append(q)
        return out
    a, b = half(p), half(p[::-1])
    return a[:-1] + b[:-1]


PLACES = []                                 # where the houses stand
SHADOWS = []


def cast(points):
    """The shadow of a convex thing on the ground."""
    SHADOWS.append(hull([(p[0] - SUN[0] / SUN[1] * p[1], p[2] - SUN[2] / SUN[1] * p[1]) for p in points]))


def cast_box(x0, y0, z0, x1, y1, z1):
    cast([(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)])


def cast_round(x, z, y0, y1, r):
    cast([(x + r * math.cos(q), y, z + r * math.sin(q)) for q in (k * math.pi / 4 for k in range(8)) for y in (y0, y1)])


# ---------------------------------------------------------------------- the houses

def window(m, x, y, w, h, shutter=None, z=0.0, cross=True, far=False):
    """On a front that looks to +z: a dark frame, the panes, shutters. far: as three flat pieces, one on the other."""
    f, s = 0.07, w * 0.42 if shutter is not None else 0.0
    m.quad((x - w / 2 - f - s, y - f, z), (w + 2 * (f + s), 0, 0), (0, h + 2 * f, 0), STROKE)
    if far:
        if s: m.quad((x - w / 2 - f - s + .04, y - f + .04, z), (w + 2 * (f + s) - .08, 0, 0), (0, h + 2 * f - .08, 0), shutter)
        m.quad((x - w / 2, y, z), (w, 0, 0), (0, h, 0), GLASS)
        return
    if cross:
        g = 0.05
        for i in (0, 1):
            for j in (0, 1):
                m.quad((x - w / 2 + i * (w / 2 + g / 2), y + j * (h / 2 + g / 2), z), (w / 2 - g / 2, 0, 0), (0, h / 2 - g / 2, 0), GLASS)
    else:
        m.quad((x - w / 2, y, z), (w, 0, 0), (0, h, 0), GLASS)
    if s:
        for x0 in (x - w / 2 - f - s, x + w / 2 + f): m.quad((x0 + .04, y - f + .04, z), (s - .08, 0, 0), (0, h + 2 * f - .08, 0), shutter)


def bricks(m, rng, w, h, n, z=0.0):
    """A few bricks here and there: the reader builds the rest."""
    for _ in range(n):
        x, y = rng.uniform(-w / 2 + .3, w / 2 - .7), rng.uniform(.4, h - .4)
        for k in range(rng.integers(1, 3)):
            m.quad((x + k * .22, y - k * .16, z), (.42, 0, 0), (0, .035, 0), STROKE)


def house(m, d, e, x, z, turn, w, depth, h, wall, roof, rows, cols, shutter, door, seed, gable=False, rise=2.0, shop=None):
    """m the solid mesh, d the marks on it, e the same marks for one far off. The front looks to +z before the turn."""
    rng = np.random.default_rng(seed)
    PLACES.append((x, z))
    for q in (m, d, e): q.at(x, 0, z, turn)
    a, o = w / 2, 0.28
    if gable:                                                   # the gable looks to the square
        m.poly([(-a, 0, 0), (a, 0, 0), (a, h, 0), (0, h + rise, 0), (-a, h, 0)], wall)
        m.quad((a, 0, 0), (0, 0, -depth), (0, h, 0), wall)
        m.quad((-a, 0, -depth), (0, 0, depth), (0, h, 0), wall)
        k = rise / a
        for s in (1, -1):
            p = [(s * (a + o), h - o * k, .35), (s * (a + o), h - o * k, -depth), (0, h + rise, -depth), (0, h + rise, .35)]
            q = [(c[0], c[1] + .16, c[2]) for c in p]
            m.poly(q if s > 0 else q[::-1], roof)
            m.poly(p[::-1] if s > 0 else p, DARKWOOD)
            c = [p[0], q[0], q[3], p[3]]
            m.poly(c if s > 0 else c[::-1], DARKWOOD, normal=(0, 0, 1))
            c = [p[1], q[1], q[0], p[0]]
            m.poly(c if s > 0 else c[::-1], DARKWOOD, normal=(s, 0, 0))
    else:
        m.quad((-a, 0, 0), (w, 0, 0), (0, h, 0), wall)
        for s in (1, -1):
            p = [(s * a, 0, 0), (s * a, 0, -depth), (s * a, h, -depth), (s * a, h + rise, -depth / 2), (s * a, h, 0)]
            m.poly(p if s > 0 else p[::-1], wall)
        k = rise / (depth / 2)
        p = [(-a - o, h - .4 * k, .4), (a + o, h - .4 * k, .4), (a + o, h + rise, -depth / 2), (-a - o, h + rise, -depth / 2)]
        q = [(c[0], c[1] + .16, c[2]) for c in p]
        m.poly(q, roof)
        m.poly(p[::-1], DARKWOOD)
        m.poly([p[0], p[1], q[1], q[0]], DARKWOOD)
        for s, i, j in ((1, 1, 2), (-1, 3, 0)): m.poly([p[i], p[j], q[j], q[i]], DARKWOOD, normal=(s, 0, 0))
        b = [(a + o, h - .4 * k + .16, -depth - .4), (-a - o, h - .4 * k + .16, -depth - .4), (-a - o, h + rise + .16, -depth / 2), (a + o, h + rise + .16, -depth / 2)]
        m.poly(b, roof)
        for _ in range(6):                                      # tiles
            f = rng.uniform(.15, .85)
            c = np.array(q[0]) * (1 - f) + np.array(q[3]) * f
            up = unit(np.array(q[3]) - np.array(q[0])) * .05
            x0 = rng.uniform(.4, w - .8)
            for j in range(rng.integers(1, 4)):
                for q_ in (d, e): q_.quad(c + np.array([x0 + j * .34, 0, 0]) - up * 5 * (j & 1), (.26, 0, 0), up, STROKE)
        cx = a * .55 * (1 if seed & 1 else -1)
        m.box(cx - .3, h + rise * .35, -depth * .36, cx + .3, h + rise + .7, -depth * .36 + .55, wall if wall != CREAM else PINK, "nsewt")
        m.box(cx - .38, h + rise + .7, -depth * .36 - .08, cx + .38, h + rise + .85, -depth * .36 + .63, STONE)
    ww, storey = 0.78, h / rows
    for r in range(rows):
        for c in range(cols):
            wx = -a + w * (c + .5) / cols
            wy = r * storey + storey * .34
            if r == 0 and (shop is not None or c == door): continue
            window(d, wx, wy, ww, storey * .42, shutter); window(e, wx, wy, ww, storey * .42, shutter, far=True)
            if r: m.box(wx - ww / 2 - .12, wy - .2, 0, wx + ww / 2 + .12, wy - .08, .16, STONE, "tbsew")
    if gable:                                                   # a round window
        for r, ink in ((.36, STROKE), (.27, GLASS)):
            for q_, n in ((d, 10), (e, 6)): q_.poly([(r * math.cos(q), h + rise * .38 + r * math.sin(q), 0) for q in (i * 2 * math.pi / n for i in range(n))], ink)
    dx = -a + w * (door + .5) / cols
    if shop is not None:                                        # a shop's window, its striped awning
        sx = dx + (1.45 if door < cols / 2 else -1.45)
        for q in (d, e): window(q, sx, .75, 1.7, 1.25, cross=False); q.quad((sx - .02, .75, 0), (.05, 0, 0), (0, 1.25, 0), STROKE)
        n = 6
        for i in range(n):
            x0, x1 = sx - 1.1 + 2.2 * i / n, sx - 1.1 + 2.2 * (i + 1) / n
            ink = shop if i % 2 == 0 else WHITE
            m.poly([(x0, 2.25, .95), (x1, 2.25, .95), (x1, 2.75, 0), (x0, 2.75, 0)], ink)
            m.poly([(x0, 2.0, .95), (x1, 2.0, .95), (x1, 2.25, .95), (x0, 2.25, .95)], ink)
        m.poly([(sx - 1.1, 2.25, .95), (sx - 1.1, 2.75, 0), (sx + 1.1, 2.75, 0), (sx + 1.1, 2.25, .95)], DARKWOOD)
    for q in (d, e): q.quad((dx - .55, 0, 0), (1.1, 0, 0), (0, 2.0, 0), STROKE); q.quad((dx - .47, 0, 0), (.94, 0, 0), (0, 1.92, 0), shutter)
    for y0 in (.25, 1.1): d.quad((dx - .32, y0, 0), (.64, 0, 0), (0, .04, 0), STROKE)
    d.quad((dx + .26, .9, 0), (.1, 0, 0), (0, .1, 0), BRASS)
    m.box(dx - .75, 0, 0, dx + .75, .16, .5, STONE, "tsew")
    bricks(d, rng, w, h, 7)
    bricks(e, np.random.default_rng(seed + 100), w, h, 5)
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    if gable: pts = [(px, py, pz) for px, py in ((-a - o, 0), (a + o, 0), (-a - o, h), (a + o, h), (0, h + rise)) for pz in (.35, -depth)]
    else: pts = [(px, py, pz) for px in (-a - o, a + o) for py, pz in ((0, 0), (0, -depth), (h, .35), (h, -depth), (h + rise, -depth / 2))]
    if turn: cast([(c * px + s * pz + x, py, -s * px + c * pz + z) for px, py, pz in pts])      # (of the northern row it lies behind)
    for q in (m, d, e): q.at(0, 0, 0)


def town():
    SHADOWS.clear(); PLACES.clear()
    out = {}

    def mesh(name):
        out[name] = Mesh(name)
        return out[name]
    # (the sky is the program's: level bands of light)
    # ---- clouds: flat, each in one plane, so only its outline is inked
    rng = np.random.default_rng(4)
    for n, (deg, up, size) in enumerate(((-38, 17, 4.2), (4, 21, 5.0), (47, 15, 3.8), (105, 18, 4.6), (160, 16, 4.4), (215, 20, 5.0), (275, 17, 4.0))):
        m = mesh("cloud%d" % n)
        c = np.array([math.sin(math.radians(deg)) * 44, up, -math.cos(math.radians(deg)) * 44])
        side = np.array([math.cos(math.radians(deg)), 0, math.sin(math.radians(deg))])
        for dx, dy, r in ((-1.0, 0, .55), (-.35, .28, .78), (.42, .2, .7), (1.05, -.02, .5)):
            r *= rng.uniform(.9, 1.1)
            pts = [c + side * (dx + r * math.cos(q)) * size + np.array([0, max(dy + r * math.sin(q), -.3), 0]) * size for q in (2 * math.pi * i / 10 for i in range(10))]
            m.poly(pts, CLOUD, normal=SUN)
    # ---- the ground
    m = mesh("ground")
    for i in range(4):
        for j in range(4): m.quad((-20 + i * 10, 0, -16 + (j + 1) * 10), (10, 0, 0), (0, 0, -10), GROUND)
    # ---- the clock tower
    tx, tz = -4.6, -11.2
    m, d = mesh("tower").at(tx, 0, tz), mesh("towermarks").at(tx, 0, tz)
    m.box(-1.9, 0, -1.9, 1.9, .7, 1.9, STONE, "tnsew")
    m.box(-1.6, .7, -1.6, 1.6, 5.4, 1.6, OCHRE, "nsew")
    m.box(-1.85, 5.4, -1.85, 1.85, 5.75, 1.85, STONE)
    m.box(-1.6, 5.75, -1.6, 1.6, 9.0, 1.6, OCHRE, "nsew")
    m.box(-1.9, 9.0, -1.9, 1.9, 9.35, 1.9, STONE)
    for x in (-1.5, 1.05):
        for z in (-1.5, 1.05): m.box(x, 9.35, z, x + .45, 10.9, z + .45, OCHRE, "nsew")
    m.round(0, 9.6, 0, [(.62, 0), (.5, .15), (.36, .7), (.1, .95)], 10, BRASS)
    m.box(-1.95, 10.9, -1.95, 1.95, 11.15, 1.95, STONE)
    apex, b = (0, 14.4, 0), 2.05
    for c, s in ((1, 0), (0, 1), (-1, 0), (0, -1)):
        m.poly([(-b * c + b * s, 11.15, b * s + b * c), (b * c + b * s, 11.15, -b * s + b * c), apex], SLATE)
    m.round(0, 14.3, 0, [(.1, 0), (.26, .2), (.26, .32), (.06, .5), (.05, 1.2), (0, 1.25)], 8, BRASS)
    for turn in (0, 90, -90):                                   # a face with its hours on three sides
        for q in (m, d): q.at(tx, 0, tz, turn)
        m.round(0, 7.4, 1.6, [(1.32, 0), (1.32, .12), (1.14, .16)], 16, BRASS, axis="z", hard=True)
        m.round(0, 7.4, 1.6, [(1.14, .16), (1.14, .10)], 16, BRASS, axis="z")
        m.poly([(1.14 * math.cos(q), 7.4 + 1.14 * math.sin(q), 1.71) for q in (i * math.pi / 8 for i in range(16))], WHITE)
        for i in range(12):
            q, r0, r1 = i * math.pi / 6, .84 if i % 3 else .74, 1.03
            u, v = np.array([math.sin(q), math.cos(q), 0]), np.array([math.cos(q), -math.sin(q), 0]) * (.04 if i % 3 else .07)
            c = np.array([0, 7.4, 1.71])
            d.poly([c + u * r1 - v, c + u * r0 - v, c + u * r0 + v, c + u * r1 + v], INK)
        window(d, 0, 2.6, .8, 1.7, None, 1.6)
        if turn == 0:
            d.quad((-.75, .7, 1.6), (1.5, 0, 0), (0, 1.35, 0), STROKE); d.quad((-.65, .7, 1.6), (1.3, 0, 0), (0, 1.27, 0), RED)
            d.quad((-.025, .7, 1.6), (.05, 0, 0), (0, 1.27, 0), STROKE)
        r = np.random.default_rng(31 + turn % 360)
        for y0, y1 in ((1.0, 5.2), (5.8, 6.0)):
            for _ in range(8 if y0 < 2 else 3):
                x, y = r.uniform(-1.4, .9), r.uniform(y0, y1)
                if x < -.95 or x > .5 or y > 4.6: d.quad((x, y, 1.6), (.45, 0, 0), (0, .04, 0), STROKE)
    for q in (m, d): q.at(0, 0, 0)
    # ---- the houses: north, west, east, south
    H, D, E = ([mesh("%s%d" % (n, i)) for i in range(12)] for n in ("house", "near", "far"))
    house(H[0], D[0], E[0], -9.9, -9.9, 0, 5.2, 4.5, 4.6, PINK, ROOF, 2, 3, SAGE, 2, 1)
    house(H[1], D[1], E[1], 1.0, -10.2, 0, 5.4, 4.5, 6.2, CREAM, SLATE, 3, 3, RED, 0, 2, shop=RED)
    house(H[2], D[2], E[2], 6.0, -10.0, 0, 4.2, 4.5, 5.0, SAGE, ROOF, 2, 3, WOOD, 1, 3, gable=True)
    house(H[3], D[3], E[3], 10.7, -10.3, 0, 4.6, 4.5, 5.6, OCHRE, ROOF, 2, 3, SLATE, 1, 4)
    house(H[4], D[4], E[4], -12.0, -4.4, 90, 5.6, 4.5, 5.4, CREAM, ROOF, 2, 3, SAGE, 1, 5)
    house(H[5], D[5], E[5], -12.2, 1.6, 90, 5.0, 4.5, 4.4, OCHRE, SLATE, 2, 3, RED, 0, 6, gable=True)
    house(H[6], D[6], E[6], 12.4, -4.6, -90, 5.4, 4.5, 4.8, PINK, SLATE, 2, 3, WOOD, 2, 7)
    house(H[7], D[7], E[7], 12.2, 1.4, -90, 5.4, 4.5, 6.0, CREAM, ROOF, 3, 3, SAGE, 0, 8, shop=VIOLET)
    house(H[8], D[8], E[8], -12.1, 7.4, 90, 5.4, 4.5, 5.8, SAGE, ROOF, 2, 3, WOOD, 1, 9)
    house(H[9], D[9], E[9], -7.4, 13.0, 180, 5.2, 4.5, 4.8, PINK, ROOF, 2, 3, SLATE, 1, 10)
    house(H[10], D[10], E[10], 12.3, 7.6, -90, 5.6, 4.5, 4.6, OCHRE, SLATE, 2, 3, RED, 1, 11, gable=True)
    house(H[11], D[11], E[11], 7.2, 13.0, 180, 5.4, 4.5, 5.2, SAGE, SLATE, 2, 3, RED, 1, 12)
    # ---- the fountain in the middle
    m = mesh("fountain")
    m.round(0, 0, 0, [(2.55, 0), (2.55, .18), (2.30, .18)], 14, STONE, hard=True)
    m.round(0, .18, 0, [(2.14, 0), (2.14, .46), (2.30, .50), (2.30, .66)], 14, STONE, hard=True)
    m.round(0, .84, 0, [(2.30, 0), (1.86, 0), (1.86, -.26)], 14, STONE, hard=True)
    m.poly([(1.87 * math.sin(q), .62, 1.87 * math.cos(q)) for q in (i * math.pi / 7 for i in range(14))], WATER, normal=(0, 1, 0))
    m.round(0, .5, 0, [(.5, 0), (.34, .3), (.24, .55), (.24, 1.0), (.4, 1.2)], 9, STONE)
    m.round(0, 1.7, 0, [(.4, 0), (.95, .22), (1.06, .42)], 12, STONE)
    m.round(0, 2.12, 0, [(1.06, 0), (.94, 0), (.86, -.1)], 12, STONE, hard=True)
    m.poly([(.88 * math.sin(q), 2.03, .88 * math.cos(q)) for q in (i * math.pi / 6 for i in range(12))], WATER, normal=(0, 1, 0))
    m.round(0, 2.0, 0, [(.2, 0), (.13, .3), (.13, .55), (.3, .75), (.22, 1.02), (0, 1.12)], 8, STONE)
    cast_round(0, 0, 0, .84, 2.3); cast_round(0, 0, 1.0, 2.1, 1.0); cast_round(0, 0, .8, 2.9, .28)
    for f in range(4):                                          # the water's six arcs, thicker where a drop is; four stages
        m = mesh("jets%d" % f)
        for i in range(6):
            q = (i + .5) * math.pi / 3
            pts, rad = [], []
            for k in range(7):
                t = k / 6
                r, y = .92 + .78 * t, 2.14 + .55 * t - 2.05 * t * t
                pts.append((math.sin(q) * r, y, math.cos(q) * r))
                rad.append((.055 + .05 * max(0.0, math.cos(2 * math.pi * (k / 2.0 - f / 4 - i * .37)))) * (0.9 if k else .6))
            m.tube(pts, rad, 4, WATER)
        m.round(0, 3.05, 0, [(.05, 0), (.07 + .02 * (f & 1), .25 + .04 * f), (.16, .42), (.05, .5), (0, .52)], 6, WATER)
    # ---- a stall with fruit, a bench, crates
    m = mesh("stall")
    sx, sz = 7.2, -4.4
    m.at(sx, 0, sz, -28)
    for x in (-1.4, 1.3):
        for z in (-.8, .7): m.box(x, 0, z, x + .1, 2.3 if z < 0 else 2.0, z + .1, WOOD, "nsew")
    m.box(-1.45, .8, -.85, 1.45, .95, .85, WOOD)
    m.box(-1.4, .25, -.8, 1.4, .8, .75, DARKWOOD, "nsew")
    for i in range(8):
        x0, x1 = -1.7 + 3.4 * i / 8, -1.7 + 3.4 * (i + 1) / 8
        ink = WHITE if i & 1 else RED
        m.poly([(x0, 2.0, 1.15), (x1, 2.0, 1.15), (x1, 2.55, -1.0), (x0, 2.55, -1.0)], ink)
        m.poly([(x0, 1.76, 1.15), (x1, 1.76, 1.15), (x1, 2.0, 1.15), (x0, 2.0, 1.15)], ink)
    m.poly([(-1.7, 2.0, 1.15), (-1.7, 2.55, -1.0), (1.7, 2.55, -1.0), (1.7, 2.0, 1.15)], DARKWOOD)
    for x, z, r, ink in ((-1.0, .3, .24, MELON), (-.5, .42, .22, MELON), (0.05, .3, .25, PUMPKIN), (.55, .44, .2, PUMPKIN), (1.0, .28, .23, RED)):
        m.ball(x, .95 + r * .8, z, r, 7, 4, ink, sy=.85)
    m.at(0, 0, 0)
    cast_box(sx - 1.5, 1.8, sz - 1.1, sx + 1.5, 2.4, sz + 1.1); cast_box(sx - 1.4, 0, sz - .8, sx + 1.4, .95, sz + .8)
    m = mesh("bench").at(-7.6, 0, 3.4, 90)
    m.box(-1.1, .48, -.28, 1.1, .58, .28, WOOD); m.box(-1.1, .72, -.36, 1.1, 1.08, -.28, WOOD)
    for x in (-.95, .8): m.box(x, 0, -.32, x + .15, .48, .24, IRON, "nsew"); m.box(x, .58, -.36, x + .15, .72, -.28, IRON, "nsew")
    m.at(0, 0, 0)
    cast_box(-7.9, .4, 2.3, -7.3, 1.0, 4.5)
    m = mesh("crates")
    for x, z, s, a in ((4.6, -7.6, .95, 12), (5.6, -7.9, .8, -20), (4.8, -7.6, .6, 38)):     # crates
        y = .95 if s < .7 else 0
        m.at(x, y, z, a)
        m.box(-s / 2, 0, -s / 2, s / 2, s, s / 2, WOOD, "tnsew")
        m.box(-s / 2 - .03, s * .42, -s / 2 - .03, s / 2 + .03, s * .58, s / 2 + .03, DARKWOOD)
        cast_box(x - s / 2, y, z - s / 2, x + s / 2, y + s, z + s / 2)
    m.at(0, 0, 0)
    # ---- two trees in their tubs, four lamps
    for n, (x, z, k) in enumerate(((-7.8, -6.3, 1.0), (7.6, 7.4, 1.12))):
        m = mesh("tree%d" % n)
        m.round(x, 0, z, [(.72, 0), (.8, .5), (.8, .62), (.62, .62)], 8, WOOD, hard=True)
        m.poly([(x + .64 * math.sin(q), .55, z + .64 * math.cos(q)) for q in (i * math.pi / 4 for i in range(8))], DARKWOOD, normal=(0, 1, 0))
        m.round(x, .5, z, [(.17, 0), (.12, 1.6 * k)], 6, DARKWOOD)
        for dx, dy, dz, r in ((0, 3.1, 0, 1.1), (-.75, 2.45, .3, .85), (.8, 2.5, .15, .8)):
            m.ball(x + dx * k, dy * k, z + dz * k, r * k, 8, 5, LEAF, sy=.9)
        cast_round(x, z, 2.0 * k, 3.6 * k, 1.05 * k); cast_round(x, z, 0, .6, .75); cast_round(x, z, .5, 2.2, .14)
    for n, (x, z) in enumerate(((-4.4, -4.6), (4.6, -4.4), (-4.4, 5.6), (4.6, 5.8))):
        m = mesh("lamp%d" % n)
        m.round(x, 0, z, [(.24, 0), (.2, .3), (.07, .42), (.055, 2.7), (.16, 2.8)], 7, IRON)
        m.round(x, 2.8, z, [(.16, 0), (.28, .5)], 6, BRASS, hard=True)
        m.round(x, 3.3, z, [(.36, 0), (.06, .28), (0, .42)], 6, IRON, hard=True, foot=True)
        cast_round(x, z, 0, 2.8, .06); cast_round(x, z, 2.75, 3.5, .28)
    # ---- what moves, each round its own middle: the cart (it goes to +z), its wheel, the man who pushes it
    m = mesh("cart")
    m.box(-.62, .72, -1.0, .62, .84, 1.0, WOOD)
    for x in (-.70, .62): m.box(x, .72, -1.0, x + .08, 1.18, 1.0, WOOD)
    m.box(-.62, .84, .92, .62, 1.18, 1.0, WOOD, "nst"); m.box(-.62, .84, -1.0, .62, 1.18, -.92, WOOD, "nst")
    for x in (-.55, .47): m.box(x, .82, -1.95, x + .08, .92, -1.0, DARKWOOD, "tbewn")
    m.box(-.8, .5, -.06, .8, .62, .06, DARKWOOD)
    for x, y, z, r, ink in ((-.28, 1.12, .55, .34, PUMPKIN), (.32, 1.1, .5, .3, PUMPKIN), (-.3, 1.1, -.12, .3, MELON), (.28, 1.12, -.2, .33, PUMPKIN), (0, 1.42, .2, .28, MELON), (0, 1.08, -.62, .28, MELON)):
        m.ball(x, y, z, r, 8, 5, ink, sy=.82)
        if ink == PUMPKIN: m.box(x - .03, y + r * .75, z - .03, x + .03, y + r * .75 + .14, z + .03, LEAF, "nsewt")
    m = mesh("wheel")                                           # its middle at 0, its axle along x
    m.round(-.05, 0, 0, [(.44, 0), (.56, 0), (.56, .1), (.44, .1), (.44, 0)], 12, DARKWOOD, axis="x", hard=True)
    m.round(-.08, 0, 0, [(0, 0), (.11, 0), (.11, .16), (0, .16)], 6, BRASS, axis="x", hard=True)
    for i in range(3):
        q = i * math.pi / 3
        u, v = np.array([0, math.cos(q), math.sin(q)]) * .45, np.array([0, -math.sin(q), math.cos(q)]) * .035
        for x, s in ((.03, 1), (-.03, -1)):
            p = [np.array([x, 0, 0]) + a for a in (-u - v, u - v, u + v, -u + v)]
            m.poly(p if s > 0 else p[::-1], WOOD, normal=(s, 0, 0))
    m = mesh("man")                                             # looks to +z; the soles at 0
    m.round(0, .66, 0, [(.30, 0), (.40, .22), (.38, .5), (.24, .74), (.12, .82)], 10, COAT, sz=.86)
    m.ball(0, 1.66, .02, .225, 9, 6, SKIN, sy=1.1)
    m.round(0, 1.76, .0, [(.36, 0), (.35, .04), (.225, .05), (.215, .2), (.13, .29), (0, .31)], 10, HAT, foot=True)
    for s in (-1, 1):
        m.tube([(s * .27, 1.32, 0), (s * .42, 1.08, .22), (s * .47, .92, .62)], [.1, .085, .06], 6, COAT)
        m.ball(s * .47, .9, .66, .075, 6, 4, SKIN)
        m.poly([(0, 1.62, .262), (s * .17, 1.56, .235), (s * .13, 1.64, .245)][::s], STROKE, normal=(0, 0, 1))
        m.poly([(s * .06, 1.72, .245), (s * .06 + .035, 1.72, .245), (s * .06 + .035, 1.79, .235), (s * .06, 1.79, .235)], INK, normal=(0, 0, 1))
    m.ball(0, 1.67, .24, .05, 5, 3, SKIN)
    m = mesh("manleg")                                          # from the hip at 0
    m.round(0, -.62, 0, [(.1, 0), (.13, .62)], 7, TROUSERS); m.box(-.09, -.72, -.12, .09, -.6, .2, HAT)
    # ---- the cat: it goes to +z, its paws at 0
    m = mesh("catbody")
    m.round(0, .46, -.42, [(0, 0), (.15, .05), (.205, .2), (.19, .48), (.2, .68), (.13, .84), (0, .9)], 10, CAT, axis="z", sz=1.1)
    for z in (-.18, .0, .18):                                   # stripes, over the back only
        for i in range(-2, 2):
            q0, q1, r = i * .42, (i + 1) * .42, .213
            m.poly([(math.sin(q) * r * .92, .455 + math.cos(q) * r, zz) for q, zz in ((q0, z + .035), (q1, z + .035), (q1, z - .035), (q0, z - .035))], ROOF, normal=(math.sin((q0 + q1) / 2), math.cos((q0 + q1) / 2), 0))
    m = mesh("cathead")                                         # its neck at 0
    m.ball(0, .13, .12, .2, 10, 6, CAT, sy=.9)
    m.ball(-.055, .07, .285, .07, 6, 4, BIB); m.ball(.055, .07, .285, .07, 6, 4, BIB)
    m.poly([(-.03, .125, .345), (0, .09, .355), (.03, .125, .345)], RED, normal=(0, 0, 1))
    for s in (-1, 1):
        a, b, c, e = np.array([s * .05, .285, .1]), np.array([s * .175, .23, .1]), np.array([s * .15, .42, .1]), np.array([s * .115, .23, .02])
        for t in ((a, b, c), (b, e, c), (e, a, c)): m.poly(list(t)[::s], CAT)
        m.poly([(s * .115, .15, .292), (s * .045, .15, .315), (s * .045, .215, .3), (s * .1, .215, .28)][::-s], WHITE, normal=(0, 0, 1))
        m.poly([(s * .095, .152, .312), (s * .062, .152, .322), (s * .062, .212, .312), (s * .095, .212, .302)][::-s], INK, normal=(0, 0, 1))
    m = mesh("catleg")                                          # from the hip at 0
    m.round(0, -.34, 0, [(.05, 0), (.055, .15), (.08, .36)], 6, CAT); m.ball(0, -.345, .03, .066, 6, 4, BIB, sz=1.3, sy=.7)
    m = mesh("cattail")                                         # one of its joints, along -z
    m.round(0, 0, -.2, [(.055, 0), (.06, .2)], 6, CAT, axis="z"); m.ball(0, 0, -.2, .056, 6, 4, CAT)
    # ---- a pigeon, a wing of it (from the shoulder along +z)
    m = mesh("pigeon")
    m.round(0, .2, -.2, [(0, 0), (.1, .1), (.12, .22), (.06, .38), (0, .42)], 7, PIGEON, axis="z")
    m.ball(0, .36, .17, .075, 6, 4, SAGE)
    m.round(0, .35, .22, [(.028, 0), (0, .09)], 4, BRASS, axis="z")
    m.poly([(-.07, .2, -.1), (.07, .2, -.1), (.1, .17, -.4), (-.1, .17, -.4)], PIGEON, normal=(0, 1, 0))
    m.poly([(-.1, .17, -.4), (.1, .17, -.4), (.07, .2, -.1), (-.07, .2, -.1)], PIGEON, normal=(0, -1, 0))
    for x in (-.05, .03): m.box(x, 0, -.01, x + .02, .12, .01, RED, "nsew")
    m = mesh("wing")
    p = [(-.12, 0, 0), (-.08, .02, .32), (.08, .02, .44), (.12, 0, 0)]
    m.poly(p, PIGEON, normal=(0, 1, 0)); m.poly(p[::-1], SLATE, normal=(0, -1, 0))
    # ---- the clock's hands, along +y, looking to +z
    m = mesh("minute"); m.box(-.045, -.2, 0, .045, .92, .04, INK, "sewtb")
    m = mesh("hour"); m.box(-.065, -.16, 0, .065, .6, .03, INK, "sewtb"); m.round(0, 0, .0, [(.11, 0), (.11, .06), (0, .06)], 8, INK, axis="z", hard=True)
    # ---- a balloon over the roofs
    m = mesh("balloon")
    m.round(0, 0, 0, [(.35, -2.2), (1.1, -1.3), (1.75, 0), (1.6, .95), (.95, 1.65), (0, 1.9)], 12, RED, inks=[VIOLET, WHITE])
    m.box(-.35, -3.5, -.35, .35, -3.0, .35, WOOD)
    for x in (-.32, .26):
        for z in (-.32, .26): m.box(x, -3.0, z, x + .06, -2.1, z + .06, DARKWOOD, "nsew")
    # ---- the shade under what moves: a disc of 1, dark
    m = mesh("shade")
    m.poly([(math.sin(q), 0, math.cos(q)) for q in (i * math.pi / 6 for i in range(12))], GROUND, .42, normal=(0, 1, 0))
    # ---- the marks on the ground: the shadows of all that stands still, then lines round the fountain and a few stones
    G = [mesh("groundmarks%d" % i) for i in range(4)]           # by where they lie: left or right, far or near
    for s in SHADOWS:
        s = [(min(max(x, -20), 20), min(max(z, -16), 24)) for x, z in s]
        m = G[(sum(q[0] for q in s) > 0) + 2 * (sum(q[1] for q in s) > 2 * len(s))]
        m.poly([(x, 0, z) for x, z in s][::-1], GROUND, .42, normal=(0, 1, 0))
    for r in (3.4, 7.0):
        n = 20 if r < 5 else 28
        for i in range(n):
            if r > 5 and i % 4 == 3: continue
            q = [2 * math.pi * (i + k) / n for k in (0, .92)]
            m = G[(math.sin(q[0]) > 0) + 2 * (math.cos(q[0]) * r > 2)]
            m.poly([(math.sin(q[0]) * r, 0, math.cos(q[0]) * r), (math.sin(q[1]) * r, 0, math.cos(q[1]) * r),
                    (math.sin(q[1]) * (r - .06), 0, math.cos(q[1]) * (r - .06)), (math.sin(q[0]) * (r - .06), 0, math.cos(q[0]) * (r - .06))], STROKE, normal=(0, 1, 0))
    rng = np.random.default_rng(12)
    for _ in range(26):                                         # a stone: its near edge and one side
        x, z = rng.uniform(-9.5, 9.5), rng.uniform(-8.5, 10.5)
        if math.hypot(x, z) < 3.7: continue
        w = rng.uniform(.3, .5)
        m = G[(x > 0) + 2 * (z > 2)]
        m.quad((x, 0, z), (w, 0, 0), (0, 0, -.045), STROKE)
        m.quad((x + w, 0, z), (.05, 0, 0), (0, 0, -.3), STROKE)
    for n in STILL: out[n].seen()
    return [out[n] for n in MESHES]


# ---------------------------------------------------------------------- the inks

BASE = {PAPER: (255, 250, 232), SKY: (150, 214, 246), CLOUD: (255, 255, 255), GROUND: (244, 222, 178), STONE: (214, 212, 214), CREAM: (255, 236, 186),
        PINK: (246, 164, 140), SAGE: (156, 206, 172), ROOF: (226, 82, 56), SLATE: (104, 140, 190), WOOD: (212, 150, 88), DARKWOOD: (150, 92, 58),
        GLASS: (134, 196, 226), WATER: (120, 212, 240), LEAF: (118, 188, 84), CAT: (255, 158, 44), BIB: (255, 244, 220), COAT: (62, 132, 122),
        SKIN: (252, 206, 168), HAT: (74, 70, 104), RED: (232, 58, 58), WHITE: (255, 252, 242), IRON: (92, 104, 116), PUMPKIN: (252, 134, 32),
        PIGEON: (178, 178, 210), BRASS: (255, 208, 62), OCHRE: (240, 190, 96), STROKE: (112, 74, 66), VIOLET: (152, 98, 192), TROUSERS: (126, 96, 90),
        MELON: (92, 168, 92), INK: (26, 20, 36)}


def mix(a, b, k): return tuple(a[i] * (1 - k) + b[i] * k for i in range(3))


def inks():
    """Three moods with four colours an ink: flat, dot, dark, the dark's line. Then the plain picture's: eight steps of light. Then
    paper, with nothing on it but the outlines."""
    pal = np.zeros((5, 256, 3))
    navy = (40, 34, 96)
    for i in range(32):
        b = BASE[i]
        day = [b, mix(tuple(c * .74 for c in b), (226, 96, 60), .16), mix(tuple(c * .66 for c in b), navy, .30), mix(tuple(c * .40 for c in b), navy, .45)]
        if i == SKY: day[1] = (108, 186, 238)
        # dusk: the light orange, the shade violet
        warm = {SKY: (255, 176, 108), CLOUD: (255, 222, 190), WATER: (246, 178, 158), GLASS: (255, 226, 120)}.get(i, (min(255, b[0] + 8), b[1] * .80, b[2] * .66))
        dusk = [warm, mix(tuple(c * .78 for c in warm), (214, 60, 90), .25), mix(tuple(c * .52 for c in warm), (74, 30, 110), .42), mix(tuple(c * .30 for c in warm), (50, 18, 84), .55)]
        # night: greys, and the cat and the brass keep their colour
        g = 255 * ((b[0] * .3 + b[1] * .59 + b[2] * .11) / 255) ** 1.25
        night = [(g * .94, g * .97, g), (g * .62, g * .66, g * .74), (g * .30, g * .33, g * .42), (g * .14, g * .15, g * .22)]
        if i == SKY: night = [(96, 104, 128), (150, 160, 184), (70, 78, 100), (40, 46, 66)]
        if i in (CAT, BIB, BRASS): night = day
        if i in (INK, PAPER): day = dusk = night = [b] * 4
        if i == STROKE: day, dusk, night = [b] * 4, [(92, 44, 62)] * 4, [(44, 44, 58)] * 4
        for p, four in enumerate((day, dusk, night)):
            for k in range(8): pal[p, i * 8 + k] = four[k & 3]
        for k in range(8):
            light = k / 7 if i != SKY else .75 + .25 * k / 7
            pal[3, i * 8 + k] = tuple(c * light for c in b)
            pal[4, i * 8 + k] = BASE[PAPER]
    pal[4, 255] = BASE[INK]
    return pal


def rgb16(c): return (int(min(255, max(0, c[0]))) >> 3) << 11 | (int(min(255, max(0, c[1]))) >> 3) << 6 | (int(min(255, max(0, c[2]))) >> 3) << 1 | 1


# ONE PRINT, for the program (ci_print.bin) and for whoever wants to know what it should look like: in a cell of 8 x 8 pixels two dots, their middles
# at (1.5, 1.5) and (5.5, 5.5), 45 degrees to each other, and the lines of the dark; for the plain picture a 4 x 4 pattern of thresholds
def prints():
    near = lambda x, c: min(abs(x - c), 8 - abs(x - c))
    dots = np.array([[int(any(near(x, c) ** 2 + near(y, c) ** 2 < 2.6 for c in (1.5, 5.5))) for x in range(8)] for y in range(8)])
    lines = np.array([[int((x + y) % 4 == 0) for x in range(8)] for y in range(8)])
    scatter = np.array(((0, 8, 2, 10), (12, 4, 14, 6), (3, 11, 1, 9), (15, 7, 13, 5)))
    return dots, lines, scatter


def print_file():
    """As ci_ink.n64rsp reads it, 16 bits each: the dots 0 or $100, the lines $200 or $300, the ink command's two vectors; the pattern, 0 to 255."""
    dots, lines, scatter = prints()
    vectors = (0x4000, 0x2000, 0xF800, 0xF000, 0xE800, 0xE000, 4, 8, 0xF800, 0x07C0, 0xFF00, 0x2000, 0xFFFF, 0, 0, 0)
    words = [*(dots.ravel() * 256), *(lines.ravel() * 256 + 512), *vectors, *(scatter[y][x & 3] * 16 + 8 for y in range(4) for x in range(8))]
    return struct.pack(">176H", *(int(w) for w in words))


def burst(folder_of_font):
    """The clock's word in a star, drawn four times as large and made small."""
    k = 4
    im = Image.new("RGBA", (128 * k, 64 * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for grow, col in ((0, (26, 20, 36, 255)), (-7 * k // 2, (232, 58, 58, 255)), (-11 * k // 2, (255, 208, 62, 255))):
        pts = []
        for i in range(32):
            q = 2 * math.pi * i / 32
            far = (1.0 if i % 2 == 0 else .74) * (1 + .06 * math.sin(i * 2.4))
            pts.append((64 * k + math.cos(q) * (60 * k * far + grow), 32 * k + math.sin(q) * (29 * k * far + grow * .8)))
        d.polygon(pts, fill=col)
    font = ImageFont.truetype(os.path.join(folder_of_font, "Lato-Regular.ttf"), 25 * k)
    d.text((64 * k, 31 * k), "BONG!", font=font, fill=(26, 20, 36, 255), anchor="mm", stroke_width=k * 5 // 4, stroke_fill=(26, 20, 36, 255))
    a = np.asarray(im.rotate(7, resample=Image.BICUBIC), float).reshape(64, k, 128, k, 4)
    w = a[..., 3:4].sum((1, 3))
    c = (a[..., :3] * a[..., 3:4]).sum((1, 3)) / np.maximum(w, 1)
    return b"".join(struct.pack(">H", rgb16(c[y, x]) if w[y, x, 0] > 255 * k * k / 2 else 0) for y in range(64) for x in range(128))


# ---------------------------------------------------------------- the check: what the start-up would refuse, found here
def strings(expr):
    """A text of the program with the longest numbers it can show: literals, Chr(10), Chr(34), Tenth(..), Str(..)."""
    out, i = "", 0
    while i < len(expr):
        if expr[i] in " +": i += 1; continue
        if expr[i] == '"':
            j = expr.index('"', i + 1); out += expr[i + 1:j]; i = j + 1; continue
        m = re.match(r"\w+", expr[i:])
        name = m.group(0); i += len(name)
        if expr[i:i + 1] == "(":
            depth = 1; i += 1
            while depth: depth += {"(": 1, ")": -1}.get(expr[i], 0); i += 1
        out += {"nl": "\n", "q": '"', "Tenth": "88.8", "Str": "8888"}[name] if name in ("nl", "q", "Tenth", "Str") else "\0" + name + "\0"
    return out


def check(folder, tool):
    here = os.path.dirname(os.path.abspath(__file__))
    src = open(os.path.join(here, "comic_ink.n64"), encoding="utf-8").read().replace("\r\n", "\n")
    pf = runpy.run_path(tool)
    wrong = []

    def no(what, got, most):
        if got > most: wrong.append("%s: %s, and there is room for %s" % (what, got, most))

    def const(name):
        v = re.search(r"#%s *= *(\$?\w+)" % name, src).group(1)
        return int(v[1:], 16) if v[0] == "$" else int(v)

    def body(name): return re.search(r"\nProcedure\.s %s\(.*?\nEndProcedure" % name, src, re.S).group(0)

    def data(label):
        text = re.search(r"\n%s:.*?\n((?:  Data\.l [^\n]*\n)+)" % label, src).group(1)
        return [[int(x) for x in l.split(None, 1)[1].split(";")[0].split(",")] for l in text.split("\n") if l]

    fonts = {}
    for name, longs in (("ci_small", const_dim(src, "fontA")), ("ci_title", const_dim(src, "fontB"))):
        b = open(os.path.join(folder, name + ".pmft"), "rb").read()
        no("the font " + name + ", bytes", len(b), longs * 8)
        fonts[name] = {0: (pf["PmFont"](b), 0)}

    def size(font, text, width=0, wrap=0, spacing=0):
        ents, lines, high = pf["layout"](fonts[font], text.encode(), width, 0, 0, 0, wrap, spacing)
        x0, x1 = min(e[0] for e in ents), max(e[0] + e[3] for e in ents)
        return x1 - x0, high, 32 + 16 * len(ents), lines

    # the title card: its two pages between #TEXT and #FOOT, its headings, its last line; what a refused start says
    wide, gap = re.search(r"LpmTextParams\((\d+), 0, #LPM_TEXT_LEFT, #LPM_TEXT_TOP, #LPM_TEXT_WRAP_WORD, (\d+)\)", src).groups()
    for page, room in (("CardOne", "cardA"), ("CardTwo", "cardB")):
        text = "".join(strings(l.split("=", 1)[1].strip().removeprefix("a + ")) for l in body(page).split("\n") if l.startswith("  a = "))
        w, h, b, lines = size("ci_small", text, int(wide), 2, int(gap))
        print("title card, %s: %d lines, %d x %d pixels of 280 x %d" % (page, lines, w, h, const("FOOT") - const("TEXT")))
        no("the title card's text " + page + ", height", h, const("FOOT") - const("TEXT")); no("the title card's text " + page + ", width", w, 280)
        no("the title card's text " + page + ", bytes", b, const_dim(src, room) * 8)
    for font, text in re.findall(r"LpmTextPrint\((small|title|font), 160, [^,]+, (\".*?)\)(?: *\n)", src):
        w = size("ci_title" if font == "title" else "ci_small", strings(text))[0]
        no('the line "%s", width' % strings(text), w, 292)
    # the captions, in every panel that shows them
    caps = {int(k): v for k, v in re.findall(r'Case (\d+) : ProcedureReturn "([^"]*)"', body("Caption"))}
    if len(caps) != const("CAPTIONS"): wrong.append("the captions: %d texts, #CAPTIONS is %d" % (len(caps), const("CAPTIONS")))
    boxes = data("panels")
    for k, v in caps.items():
        w, h, b, _ = size("ci_small", v)
        no('caption %d "%s", bytes' % (k, v), b, 2048); no('caption %d "%s", height' % (k, v), h, 17)
    shots = data("shots")
    for i, s in enumerate(shots):
        for p in range(3 if s[1] else 1):
            if s[5 + p] < 0: continue
            x0, _, x1, _ = boxes[s[1]][p * 4:p * 4 + 4]
            no('caption %d "%s" in panel %d of shot %d, width of its box' % (s[5 + p], caps[s[5 + p]], p, i), size("ci_small", caps[s[5 + p]])[0] + 12, x1 - x0 + 4)
    no("the shots' fields", sum(s[0] for s in shots), const("ROUND")); no("#ROUND", const("ROUND"), sum(s[0] for s in shots))
    # the two lines of figures, with every name they can begin with
    for name, first in (("HeadOne", "ViewName"), ("HeadTwo", "Work")):
        rest = strings(re.search(r"ProcedureReturn (.*)", body(name)).group(1))
        for begin in re.findall(r'ProcedureReturn "([^"]*)"', body(first)):
            text = rest.replace("\0" + first + "\0", begin)
            w = size("ci_small", text)[0]
            print('figures "%s": %d pixels of %d' % (text, w, const("FIGURES") - 24)); no('the figures "%s", width' % text, w, const("FIGURES") - 24)
    # the program's names for the meshes, and its houses' places
    for name, first in re.findall(r"#ME_(\w+) = (\d+)", src):
        have = MESHES[int(first)].rstrip("0123456789")
        if have != name.lower(): wrong.append("#ME_%s = %s is the mesh %s" % (name, first, MESHES[int(first)]))
    spots = [q for row in data("middles") for q in row]
    for i, (x, z) in enumerate(PLACES):
        if (round(x * 10), round(z * 10)) != tuple(spots[i * 2:i * 2 + 2]): wrong.append("middles: house %d stands at %s, %s" % (i, x, z))
    # the lights: parts of full light, 1.0. One over 2.0, or a sum the library would stop at 2.0, is a wrong unit; over 1.0 the red would no
    # longer be the ink's number and the green no longer the light
    number = lambda e: float(eval(e.strip().replace("#SUN_", "SUN_"), {"__builtins__": {}}, dict(zip(("SUN_X", "SUN_Y", "SUN_Z"), SUN))))
    ambient = [number(e) for e in re.search(r"\n  LpmT3dAmbient\(([^)]*)\)", src).group(1).split(",")]
    lamps = [[number(e) for e in m.split(",")[1:]] for m in re.findall(r"\n  LpmT3dLightDir\(([^)]*)\)", src)]
    for c, name in enumerate(("red", "green", "blue")):
        parts = [ambient[c]] + [l[3 + c] for l in lamps]
        for v in parts:
            if not 0 <= v <= 2.0: wrong.append("the light's %s: %s, and 1.0 is full, 2.0 the most the library takes" % (name, v))
        if sum(parts) > 1.0001: wrong.append("the light's %s, all together: %s, and over 1.0 it is no longer what the ink command reads" % (name, sum(parts)))
    if abs(ambient[0] - 1) > 1e-9 or any(l[3] for l in lamps): wrong.append("the light's red must be 1.0 from everywhere: it carries the ink's number")
    if abs(ambient[1] - AMBIENT) > .01 or abs(lamps[0][4] - (1 - AMBIENT)) > .01: wrong.append("the light's green: %s and %s, the town is made for %s and %s" % (ambient[1], lamps[0][4], AMBIENT, 1 - AMBIENT))
    # the meshes as the library lays them out: 80 bytes, 24 a vertex (to whole 16), 16 a batch, 24 for every 8 triangles of one
    at, end = const("MESHES"), const("MESHES_END")
    meshes = town()
    no("the meshes' number", len(meshes), const("MESH_COUNT")); no("#MESH_COUNT", const("MESH_COUNT"), len(meshes))
    for m in meshes:
        used, k = 80 + 24 * ((len(m.v) + 15) & ~15), 0
        while k < len(m.t):
            lo, hi, n = 1 << 30, -1, 0
            while k + n < len(m.t) and n < 32:
                l, h = min(lo, *m.t[k + n]), max(hi, *m.t[k + n])
                if h - (l & ~3) >= 32: break
                lo, hi, n = l, h, n + 1
            used += 16 + 24 * ((n + 7) // 8); k += n
        no("the mesh " + m.name + ", its end with its waiting triangles", at + used + 6 * len(m.t), end)
        at = (at + used + 15) & ~15
    print("the meshes: %d bytes of %d" % (at - const("MESHES"), end - const("MESHES")))
    for name, most in (("ci_town.bin", const("LISTS_ROOM")), ("ci_inks.bin", 2560), ("ci_burst.bin", 16384), ("ci_print.bin", const("PRINT_BYTES"))):
        n = os.path.getsize(os.path.join(folder, name)); no(name + ", bytes", n, most)
        if name != "ci_town.bin" and n != most: wrong.append("%s: %d bytes, not %d" % (name, n, most))
    if wrong:
        for w in wrong: print("ComicInk does not fit: " + w)
        sys.exit(1)
    print("the check: every text, mesh and palette fits")


def const_dim(src, name): return int(re.search(r"Dim %s\.q\[(\d+)\]" % name, src).group(1))


def main():
    if sys.argv[1] == "--check": return check(sys.argv[2], sys.argv[3])
    folder, here = sys.argv[1], os.path.dirname(os.path.abspath(__file__))
    meshes = town()
    b = struct.pack(">4I", len(meshes), 0, 0, 0)
    for i, m in enumerate(meshes):
        b += struct.pack(">4I", i, len(m.v), len(m.t), 0)
        for p, n, ink, o in m.v:
            q = [round(c * UNIT) for c in p]
            assert all(-32768 <= c < 32768 for c in q), m.name
            b += struct.pack(">6h2BH", *q, *[round(c * 32767) for c in n], ink, round(o * 255), 0)
        for t in m.t: b += struct.pack(">4H", *t, 0)
        assert 0 < len(m.v) <= 2048 and all(max(t) - min(t) < 32 for t in m.t), (m.name, len(m.v))
    open(os.path.join(folder, "ci_town.bin"), "wb").write(b)
    b2 = b"".join(struct.pack(">H", rgb16(c)) for p in inks() for c in p)
    open(os.path.join(folder, "ci_inks.bin"), "wb").write(b2)
    open(os.path.join(folder, "ci_burst.bin"), "wb").write(burst(here))
    open(os.path.join(folder, "ci_print.bin"), "wb").write(print_file())
    print("the town: %d meshes, %d vertices, %d triangles, %d bytes" % (len(meshes), sum(len(m.v) for m in meshes), sum(len(m.t) for m in meshes), len(b)))


if __name__ == "__main__":
    main()
