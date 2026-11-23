"""Carte OACI -> tuiles Web Mercator 512 px (WebP) pour l'appli mobile (rendu GPU MapLibre).
À lancer sur le PC, dans le dossier de ton appli PC (carte_oaci.pdf + calage).
Usage : python export_tiles_for_mobile.py C:\\chemin\\vfr-mobile [--minzoom 5] [--maxzoom 10] [--quality 80]
Dépendances : pymupdf, Pillow, numpy (pip install numpy)."""
import argparse, json, math, os, shutil, sys
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
WGS_A, WGS_E, TS = 6378137.0, 0.0818191908426, 512
SCALES = [0.125, 0.25, 0.5, 1, 2, 3, 4, 6]   # px par point PDF disponibles


def geo_to_pdf(M, lat, lon):
    """Même Lambert + similitude que maptiles.py, version numpy. Renvoie (x, y) en points PDF."""
    n, p0 = M["n"], math.radians(M["phi_ref"])
    t = lambda p: np.tan(np.pi / 4 - p / 2) / (((1 - WGS_E * np.sin(p)) / (1 + WGS_E * np.sin(p))) ** (WGS_E / 2))
    rho0 = WGS_A * (math.cos(p0) / math.sqrt(1 - (WGS_E * math.sin(p0)) ** 2)) / n
    rho = rho0 * (t(np.radians(lat)) / t(p0)) ** n
    th = n * np.radians(lon)
    z = rho * np.sin(th) + 1j * (-(rho0 - rho * np.cos(th)))
    w = complex(*M["a"]) * z + complex(*M["b"])
    return w.real, w.imag


def tile_lonlat(z, x, y):
    k = 2 ** z
    i = (x + (np.arange(TS) + .5) / TS) / k
    j = (y + (np.arange(TS) + .5) / TS) / k
    lon = i * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * j))))
    return np.meshgrid(lon, lat)  # (lon[TS,TS], lat[TS,TS])


def sample(img, px, py):
    """Interpolation bilinéaire. px, py : coordonnées pixel source (flottantes)."""
    h, w, _ = img.shape
    inside = (px >= 0) & (py >= 0) & (px <= w - 1) & (py <= h - 1)
    px, py = np.clip(px, 0, w - 1), np.clip(py, 0, h - 1)
    x0, y0 = np.floor(px).astype(int), np.floor(py).astype(int)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    fx, fy = (px - x0)[..., None], (py - y0)[..., None]
    out = (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x1] * fx * (1 - fy)
           + img[y1, x0] * (1 - fx) * fy + img[y1, x1] * fx * fy)
    return out, inside


def out_m(z, lat):
    return 40075016.686 * math.cos(math.radians(lat)) / (TS * 2 ** z)


def chart_extent(M):
    la, lo = np.meshgrid(np.arange(30, 60, .05), np.arange(-15, 20, .05), indexing="ij")
    x, y = geo_to_pdf(M, la, lo)
    ok = (x >= 0) & (y >= 0) & (x <= M["W"]) & (y <= M["H"])
    if not ok.any():
        raise SystemExit("Le calage ne place la page dans aucune zone Europe : vérifie la calibration.")
    return float(lo[ok].min()), float(la[ok].min()), float(lo[ok].max()), float(la[ok].max())


def txy(z, lon, lat):
    k = 2 ** z
    return (int((lon + 180) / 360 * k),
            int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k))


def build_tiles(M, get_raster, out, minz, maxz, quality=80, log=print):
    w, s, e, n = chart_extent(M)
    shutil.rmtree(out, ignore_errors=True)
    os.makedirs(out)
    m_per_pt = 1.0 / abs(complex(*M["a"]))
    cur_scale, img, total = None, None, 0
    for z in range(minz, maxz + 1):
        x0, y1 = txy(z, w, s); x1, y0 = txy(z, e, n)
        need = m_per_pt / out_m(z, (s + n) / 2)
        sc = next((c for c in SCALES if c >= need * 0.85), SCALES[-1])
        if sc != cur_scale:
            img, cur_scale = None, sc
            img = get_raster(sc)
        count = 0
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                lon, lat = tile_lonlat(z, x, y)
                X, Y = geo_to_pdf(M, lat, lon)
                rgb, inside = sample(img, X * sc - .5, Y * sc - .5)
                if not inside.any():
                    continue
                rgba = np.dstack([rgb, inside * 255.0]).clip(0, 255).astype(np.uint8)
                d = os.path.join(out, str(z), str(x)); os.makedirs(d, exist_ok=True)
                Image.fromarray(rgba, "RGBA").save(os.path.join(d, f"{y}.webp"), "WEBP", quality=quality, method=4)
                count += 1
        total += count
        log(f"  zoom {z} : {count} tuiles (raster x{sc})")
    meta = {"bounds": [w, s, e, n], "minzoom": minz, "maxzoom": maxz, "tileSize": TS, "tiles": total}
    json.dump(meta, open(os.path.join(out, "meta.json"), "w"))
    return meta


def auto_maxzoom(M, scale_max=5, cap=11):
    w, s, e, n = chart_extent(M)
    m_per_pt = 1.0 / abs(complex(*M["a"]))
    for z in range(8, cap + 1):
        if out_m(z, (s + n) / 2) <= m_per_pt / scale_max:
            return z
    return cap


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("mobile_dir")
    ap.add_argument("--minzoom", type=int, default=5)
    ap.add_argument("--maxzoom", type=int, default=None)
    ap.add_argument("--quality", type=int, default=80)
    a = ap.parse_args()
    import pymupdf
    from maptiles import MAP_PDF, current_map_model
    M = current_map_model()
    doc = pymupdf.open(MAP_PDF)

    def pdf_raster(sc):
        if sc < 1:
            base = pdf_raster(1)
            im = Image.fromarray(base).resize((max(1, int(base.shape[1] * sc)), max(1, int(base.shape[0] * sc))), Image.LANCZOS)
            return np.asarray(im)
        pix = doc[0].get_pixmap(matrix=pymupdf.Matrix(sc, sc), alpha=False, colorspace=pymupdf.csRGB)
        return np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)

    mz = a.maxzoom or auto_maxzoom(M)
    print(f"Export des tuiles z{a.minzoom} à z{mz}…")
    meta = build_tiles(M, pdf_raster, os.path.join(a.mobile_dir, "www", "map"), a.minzoom, mz, a.quality)
    mb = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(os.path.join(a.mobile_dir, "www", "map")) for f in fs) / 1e6
    print(f"OK : {meta['tiles']} tuiles, {mb:.0f} Mo")
