package fr.vfr.pdfmap;

/** Reprojection Web Mercator (tuiles 1024 px et image VAC pleine résolution sans LOD). Pur Java, sans Android. */
final class TileWarp {
    static final double A = 6378137.0, E = 0.0818191908426;
    static final int TS = 1024, N = 32, STEP = TS / N;

    final double n, p0, rho0, ar, ai, br, bi, W, H;
    final double[] nx = new double[(N + 1) * (N + 1)], ny = new double[(N + 1) * (N + 1)];
    double x0, y0, x1, y1, latC;
    double[] inv = null;                    // modèle affine : (lon, lat) -> (x, y) = [ix0, ix1, ix2, iy0, iy1, iy2]
    double mpp = 0, cx0, cy0, cx1, cy1;     // mètres par point (modèle affine) et cadre de la carte (découpage)

    TileWarp(double n, double phiRef, double ar, double ai, double br, double bi, double W, double H) {
        this.n = n; this.ar = ar; this.ai = ai; this.br = br; this.bi = bi; this.W = W; this.H = H;
        this.p0 = Math.toRadians(phiRef);
        this.rho0 = A * (Math.cos(p0) / Math.sqrt(1 - Math.pow(E * Math.sin(p0), 2))) / n;
        this.cx0 = 0; this.cy0 = 0; this.cx1 = W; this.cy1 = H;
    }

    /** Cartes VAC géoréférencées par leurs graduations : relation affine (lon, lat) -> point PDF, sans projection intermédiaire. */
    void useAffine(double[] inverse, double metersPerPt) { this.inv = inverse; this.mpp = metersPerPt; }

    /** Ne garde que le cadre de la carte (les marges et légendes de la page restent transparentes). */
    void setClip(double x0, double y0, double x1, double y1) { cx0 = Math.max(0, x0); cy0 = Math.max(0, y0); cx1 = Math.min(W, x1); cy1 = Math.min(H, y1); }

    private static double t(double p) {
        double s = Math.sin(p);
        return Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - E * s) / (1 + E * s), E / 2);
    }

    /** lat/lon (degrés) -> point PDF (x, y) en points, y vers le bas. */
    void geoToPdf(double lat, double lon, double[] o) {
        if (inv != null) { o[0] = inv[0] * lon + inv[1] * lat + inv[2]; o[1] = inv[3] * lon + inv[4] * lat + inv[5]; return; }
        double rho = rho0 * Math.pow(t(Math.toRadians(lat)) / t(p0), n), th = n * Math.toRadians(lon);
        double X = rho * Math.sin(th), Z = -(rho0 - rho * Math.cos(th));
        o[0] = ar * X - ai * Z + br;
        o[1] = ar * Z + ai * X + bi;
    }

    /** point PDF (x, y) -> [lat, lon] en degrés (inverse exact du modèle affine ou Lambert). */
    void pdfToGeo(double x, double y, double[] outLatLon) {
        if (inv != null) {
            double dx = x - inv[2], dy = y - inv[5];
            double det = inv[0] * inv[4] - inv[1] * inv[3];
            outLatLon[1] = (inv[4] * dx - inv[1] * dy) / det;
            outLatLon[0] = (-inv[3] * dx + inv[0] * dy) / det;
            return;
        }
        double dx = x - br, dy = y - bi, m2 = ar * ar + ai * ai;
        double X = (ar * dx + ai * dy) / m2;
        double Z = (-ai * dx + ar * dy) / m2;
        double rho = Math.hypot(X, rho0 + Z);
        double th = Math.atan2(X, rho0 + Z);
        double lon = Math.toDegrees(th / n);
        double targetT = t(p0) * Math.pow(rho / rho0, 1.0 / n);
        double phi = Math.PI / 2 - 2 * Math.atan(targetT);
        for (int it = 0; it < 6; it++) {
            double es = E * Math.sin(phi);
            phi = Math.PI / 2 - 2 * Math.atan(targetT * Math.pow((1 - es) / (1 + es), E / 2));
        }
        outLatLon[0] = Math.toDegrees(phi);
        outLatLon[1] = lon;
    }

    static double outM(int z, double lat) { return 40075016.686 * Math.cos(Math.toRadians(lat)) / (TS * Math.pow(2, z)); }

    double mPerPt() { return mpp > 0 ? mpp : 1.0 / Math.hypot(ar, ai); }

    /** Calcule les noeuds du maillage et la zone source (clippée à la page). false si la tuile est hors carte. */
    boolean mesh(int z, int x, int y) {
        double k = Math.pow(2, z), minX = 1e18, minY = 1e18, maxX = -1e18, maxY = -1e18;
        double[] o = new double[2];
        for (int j = 0; j <= N; j++) {
            double lat = Math.toDegrees(Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + j * STEP / (double) TS) / k))));
            if (j == N / 2) latC = lat;
            for (int i = 0; i <= N; i++) {
                double lon = (x + i * STEP / (double) TS) / k * 360 - 180;
                geoToPdf(lat, lon, o);
                nx[j * (N + 1) + i] = o[0]; ny[j * (N + 1) + i] = o[1];
                minX = Math.min(minX, o[0]); maxX = Math.max(maxX, o[0]);
                minY = Math.min(minY, o[1]); maxY = Math.max(maxY, o[1]);
            }
        }
        x0 = Math.max(cx0, minX - 2); y0 = Math.max(cy0, minY - 2);
        x1 = Math.min(cx1, maxX + 2); y1 = Math.min(cy1, maxY + 2);
        return x1 > x0 + 0.5 && y1 > y0 + 0.5;
    }

    /** Pixels par point PDF à utiliser pour rendre la zone source (pleine finesse vectorielle + LOD upscale). */
    double regionScale(int z) {
        double sc = Math.min(24.0, Math.max(0.05, mPerPt() / outM(z, latC) * 1.5));
        double dim = Math.max(x1 - x0, y1 - y0) * sc;
        return dim > 3800 ? sc * 3800 / dim : sc;
    }

    /** Emprise géographique [west, south, east, north] du cadre de découpe [cx0, cy0, cx1, cy1]. */
    double[] clipGeoBounds() {
        double west = 1e9, south = 1e9, east = -1e9, north = -1e9;
        double[] ll = new double[2];
        int steps = 16;
        for (int i = 0; i <= steps; i++) {
            double u = (double) i / steps;
            double x = cx0 + (cx1 - cx0) * u;
            double y = cy0 + (cy1 - cy0) * u;
            double[][] pts = { { x, cy0 }, { x, cy1 }, { cx0, y }, { cx1, y } };
            for (double[] p : pts) {
                pdfToGeo(p[0], p[1], ll);
                south = Math.min(south, ll[0]); north = Math.max(north, ll[0]);
                west = Math.min(west, ll[1]); east = Math.max(east, ll[1]);
            }
        }
        return new double[] { west, south, east, north };
    }

    /** Reprojette l'intégralité du cadre VAC [cx0, cy0, cx1, cy1] en une seule image Web Mercator pleine qualité (sans LOD). */
    int[] warpFullImage(int[] src, int sw, int sh, double sc, double[] bounds, int outW, int outH) {
        int[] out = new int[outW * outH];
        int w1 = sw - 1, h1 = sh - 1;
        double west = bounds[0], south = bounds[1], east = bounds[2], north = bounds[3];
        double myN = Math.log(Math.tan(Math.PI / 4 + Math.toRadians(north) / 2));
        double myS = Math.log(Math.tan(Math.PI / 4 + Math.toRadians(south) / 2));
        double[] o = new double[2];
        for (int py = 0; py < outH; py++) {
            double my = myN - ((py + 0.5) / outH) * (myN - myS);
            double lat = Math.toDegrees(2 * Math.atan(Math.exp(my)) - Math.PI / 2);
            for (int px = 0; px < outW; px++) {
                double lon = west + ((px + 0.5) / outW) * (east - west);
                geoToPdf(lat, lon, o);
                double X = o[0], Y = o[1];
                if (X < cx0 || Y < cy0 || X > cx1 || Y > cy1) continue;
                double sx = Math.min(w1, Math.max(0, (X - cx0) * sc - 0.5));
                double sy = Math.min(h1, Math.max(0, (Y - cy0) * sc - 0.5));
                int ix = (int) sx, iy = (int) sy, jx = Math.min(w1, ix + 1), jy = Math.min(h1, iy + 1);
                double gx = sx - ix, gy = sy - iy;
                int p00 = src[iy * sw + ix], p10 = src[iy * sw + jx], p01 = src[jy * sw + ix], p11 = src[jy * sw + jx];
                int r = 0;
                for (int sh2 = 16; sh2 >= 0; sh2 -= 8) {
                    double val = ((p00 >> sh2) & 255) * (1 - gx) * (1 - gy) + ((p10 >> sh2) & 255) * gx * (1 - gy)
                               + ((p01 >> sh2) & 255) * (1 - gx) * gy + ((p11 >> sh2) & 255) * gx * gy;
                    r |= ((int) Math.round(val) & 255) << sh2;
                }
                out[py * outW + px] = 0xFF000000 | r;
            }
        }
        return out;
    }

    /** src : pixels ARGB de la zone [x0,x1]x[y0,y1] rendue à l'échelle sc. Renvoie la tuile ARGB (transparente hors page). */
    int[] warp(int[] src, int sw, int sh, double sc) {
        int[] out = new int[TS * TS];
        int w1 = sw - 1, h1 = sh - 1;
        for (int py = 0; py < TS; py++) {
            double v = (py + .5) / STEP; int cj = Math.min(N - 1, (int) v); double fy = v - cj;
            for (int px = 0; px < TS; px++) {
                double u = (px + .5) / STEP; int ci = Math.min(N - 1, (int) u); double fx = u - ci;
                int a = cj * (N + 1) + ci, b = a + 1, c = a + N + 1, d = c + 1;
                double X = (nx[a] * (1 - fx) + nx[b] * fx) * (1 - fy) + (nx[c] * (1 - fx) + nx[d] * fx) * fy;
                double Y = (ny[a] * (1 - fx) + ny[b] * fx) * (1 - fy) + (ny[c] * (1 - fx) + ny[d] * fx) * fy;
                if (X < cx0 || Y < cy0 || X > cx1 || Y > cy1) continue;   // hors du cadre de la carte : transparent
                double sx = Math.min(w1, Math.max(0, (X - x0) * sc - .5)), sy = Math.min(h1, Math.max(0, (Y - y0) * sc - .5));
                int ix = (int) sx, iy = (int) sy, jx = Math.min(w1, ix + 1), jy = Math.min(h1, iy + 1);
                double gx = sx - ix, gy = sy - iy;
                int p00 = src[iy * sw + ix], p10 = src[iy * sw + jx], p01 = src[jy * sw + ix], p11 = src[jy * sw + jx];
                int r = 0;
                for (int sh2 = 16; sh2 >= 0; sh2 -= 8) {
                    double val = ((p00 >> sh2) & 255) * (1 - gx) * (1 - gy) + ((p10 >> sh2) & 255) * gx * (1 - gy)
                               + ((p01 >> sh2) & 255) * (1 - gx) * gy + ((p11 >> sh2) & 255) * gx * gy;
                    r |= ((int) Math.round(val) & 255) << sh2;
                }
                out[py * TS + px] = 0xFF000000 | r;
            }
        }
        return out;
    }
}
