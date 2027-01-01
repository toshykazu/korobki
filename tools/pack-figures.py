#!/usr/bin/env python3
"""Pack the figure STL files into figures/<id>.js for the lodgement page (lodgement.html).

Each STL is welded, decimated to about TARGET triangles, quantised to 16 bits per axis
inside its bounding box and stored as gzip + base64 in a plain script that registers
itself with LodgementFigures.add(...). A plain script (not fetch) keeps the page working
from file://. The format is read by decodeMesh() in lodgement-geometry.js:

  gzip( u32 vertexCount, u32 indexCount,
        zigzag delta of each u16 coordinate (x y z interleaved), low bytes then high bytes,
        indices as varint of (high - index), where high is the next unseen vertex )

Vertices are renumbered in order of first use, so every index is <= high.

Usage (needs numpy and fast-simplification):
  python3 tools/pack-figures.py            # every figure of FIGURES
  python3 tools/pack-figures.py nessie ak47
"""
import base64, gzip, json, os, sys
import numpy as np
import fast_simplification as fs

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'figures')
DDX = os.path.expanduser('~/Downloads/ddx models/')
TORN = os.path.expanduser('~/Downloads/3D Printing/!Torn Items/')
TARGET = 250_000

# id -> source STL. The newest version of each model (owner's choice, 2027-01).
FIGURES = {
    'stingray': TORN + 'Stingray Plushie/0176_StingrayPlushie_618_print_03.stl',
    'horse-head': DDX + 'Horse Head/0398_HorsesHead_580_print_03.stl',
    # Not 'xxx': ad blockers refuse to load a file called xxx.js.
    'moonshine': DDX + 'Bottle of Moonshine/M0339_BottleOfMoonshine_986_Print.stl',
    'first-aid-kit': DDX + 'First Aid Kit/M0217_FirstAidKit_pring-new.stl',
    'melee-cache': DDX + 'Melee Cache/Melee_cache.stl',
    'nessie': DDX + 'Nessie Plushie/M0183_NessiePlushie_267_print.stl',
    'ak47': DDX + 'Gold Plated AK-47/M0133_GoldPlated_AK47_Print-new.stl',
    'armalite': DDX + 'ArmaLite/M0023_ArmaLiteM_15A4_0400_print.stl',
    'xanax': DDX + 'Xanax/M0170_Xanax_208_print_02.stl',
    'cesium-137': DDX + 'Cesium-137/M0464_Cesium137_336_print-new.stl',
    'jackhammer': DDX + 'Jackhammer/M0035_Jackhammer_0224_print_3.stl',
    'chainsaw': DDX + 'Chainsaw/0011_Chainsaw_print-new.stl',
    'donator-pack': DDX + 'Donator Pack/donator_pack.stl',
    'love-juice': DDX + 'Love Juice/M0245_LoveJuice_872_print.stl',
    'armor-cache': DDX + 'Armor Cache/armor_cache.stl',
    'diamond-blade-knife': DDX + 'Diamond Blade Knife/M0006_DiamondBladeKnife_print-new.stl',
}


def load_stl(path):
    size = os.path.getsize(path)
    n = int(np.fromfile(path, dtype='<u4', count=1, offset=80)[0])
    with open(path, 'rb') as f:
        head = f.read(5)
    if 84 + 50 * n == size or (84 + 50 * n <= size and not head.startswith(b'solid')):
        tri = np.memmap(path, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]),
                        mode='r', offset=84, shape=(n,))['v']
        return np.asarray(tri, dtype=np.float64).reshape(-1, 3)
    v = [l.split()[1:4] for l in open(path, errors='ignore') if l.strip().startswith('vertex')]
    return np.array(v, dtype=np.float64)


def weld(soup):
    pts, inv = np.unique(np.round(soup, 5), axis=0, return_inverse=True)
    faces = inv.reshape(-1, 3)
    faces = faces[(faces[:, 0] != faces[:, 1]) & (faces[:, 1] != faces[:, 2]) & (faces[:, 0] != faces[:, 2])]
    return pts, faces


def encode(p, f, size):
    # 14 significant bits (about 0.01 mm on a 140 mm model): the low two bits are noise.
    q = (np.rint((p / size + .5) * 16383) * 4).clip(0, 65535).astype(np.int64)
    # Faces in Morton order of their centres keep neighbouring indices close (smaller varints,
    # better gzip); then vertices are renumbered by first use.
    c = ((q[f].mean(1)) / 65536 * 1024).astype(np.int64).clip(0, 1023)
    key = np.zeros(len(f), dtype=np.int64)
    for b in range(10):
        for a in range(3):
            key |= ((c[:, a] >> b) & 1) << (3 * b + a)
    f = f[np.argsort(key, kind='stable')]
    flat = f.reshape(-1)
    remap = np.full(len(p), -1, dtype=np.int64)
    nxt = 0
    for i, v in enumerate(flat):
        if remap[v] < 0:
            remap[v] = nxt
            nxt += 1
    used = np.flatnonzero(remap >= 0)
    pts = np.zeros((nxt, 3), dtype=np.int64)
    pts[remap[used]] = q[used]
    idx = remap[flat]
    coords = pts.reshape(-1)
    delta = coords - np.concatenate([[0, 0, 0], coords[:-3]])  # per axis, from the previous vertex
    delta = ((delta + 32768) % 65536) - 32768  # wrap to int16, as the u16 decoder adds modulo 2^16
    zz = ((delta << 1) ^ (delta >> 31)) & 0xFFFF
    out = bytearray(np.array([nxt, len(idx)], dtype='<u4').tobytes())
    out += (zz & 0xFF).astype(np.uint8).tobytes()
    out += (zz >> 8).astype(np.uint8).tobytes()
    high = 0
    var = bytearray()
    for v in idx.tolist():
        d = high - v
        if d < 0:
            raise ValueError('index order')
        if d == 0:
            high += 1
        while d > 127:
            var.append((d & 127) | 128)
            d >>= 7
        var.append(d)
    out += var
    return gzip.compress(bytes(out), 9, mtime=0)


def pack(fid, path):
    soup = load_stl(path)
    p, f = weld(soup)
    size = np.ptp(p, axis=0)
    centre = (p.max(0) + p.min(0)) / 2
    p = p - centre
    tris = len(f)
    if tris > TARGET:
        p, f = fs.simplify(p.astype(np.float32), f.astype(np.int64), target_count=TARGET, agg=6)
        p = np.clip(p.astype(np.float64), -size / 2, size / 2)
    data = encode(p, f, size)
    meta = {'id': fid, 'size': [round(float(s), 4) for s in size], 'triangles': int(len(f)),
            'source': os.path.basename(path), 'sourceTriangles': int(tris)}
    js = ('// Generated by tools/pack-figures.py from %s. Do not edit.\n'
          'LodgementFigures.add(%s, "%s");\n') % (meta['source'], json.dumps(meta), base64.b64encode(data).decode())
    with open(os.path.join(OUT, fid + '.js'), 'w') as out:
        out.write(js)
    print(fid, meta['size'], tris, '->', len(f), 'triangles,', round(len(js) / 1e6, 2), 'MB', flush=True)


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for fid in sys.argv[1:] or FIGURES:
        pack(fid, FIGURES[fid])
