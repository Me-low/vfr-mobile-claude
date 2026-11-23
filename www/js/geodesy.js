const $ = id => document.getElementById(id);
// Géodésie légère : les tuiles sont déjà géoréférencées (Web Mercator), plus de Lambert côté téléphone.
const rad = d => d * Math.PI / 180;
function gcDistNm(a, b) { const R = 3440.065, dl = rad(b[0] - a[0]), dn = rad(b[1] - a[1]);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))); }
function trueCourse(a, b) { const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; }
function destPoint(lat, lon, brg, nm) {   // [lat, lon] à nm milles dans la direction brg (vrai)
  const d = nm / 3440.065, b = rad(brg), la = rad(lat), lo = rad(lon);
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lo + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [la2 * 180 / Math.PI, lo2 * 180 / Math.PI];
}

// ---- Lambert (cartes OACI françaises, mêmes paramètres que maptiles.py) + calage ----
const WGS_A = 6378137.0, WGS_E = 0.0818191908426, LCC_N = 0.7256, LCC_PHI = 46.5;
const lccT = p => { const s = Math.sin(p); return Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - WGS_E * s) / (1 + WGS_E * s), WGS_E / 2); };
const lccRho0 = (n, phi) => { const p0 = rad(phi); return WGS_A * (Math.cos(p0) / Math.sqrt(1 - Math.pow(WGS_E * Math.sin(p0), 2))) / n; };
function lccXY(lat, lon, n = LCC_N, phi = LCC_PHI) {
  const rho0 = lccRho0(n, phi), rho = rho0 * Math.pow(lccT(rad(lat)) / lccT(rad(phi)), n), th = n * rad(lon);
  return [rho * Math.sin(th), rho0 - rho * Math.cos(th)];
}
function geoToPdf(M, lat, lon) {
  const [X, Y] = lccXY(lat, lon, M.n, M.phi_ref), Z = -Y;
  return [M.a[0] * X - M.a[1] * Z + M.b[0], M.a[0] * Z + M.a[1] * X + M.b[1]];
}
// Moindres carrés (similitude complexe) : pts = [{x, y, lat, lon}] avec x,y en points PDF
function buildModel(pts, W, H) {
  if (pts.length < 2) throw new Error('Il faut au moins 2 points.');
  const zs = pts.map(p => { const [X, Y] = lccXY(p.lat, p.lon); return [X, -Y]; }), ws = pts.map(p => [p.x, p.y]);
  const mean = a => [a.reduce((s, v) => s + v[0], 0) / a.length, a.reduce((s, v) => s + v[1], 0) / a.length];
  const zm = mean(zs), wm = mean(ws);
  let den = 0, nr = 0, ni = 0;
  zs.forEach((z, i) => { const zr = z[0] - zm[0], zi = z[1] - zm[1], wr = ws[i][0] - wm[0], wi = ws[i][1] - wm[1];
    den += zr * zr + zi * zi; nr += zr * wr + zi * wi; ni += zr * wi - zi * wr; });
  if (den < 1e6) throw new Error('Points trop proches : écarte-les davantage.');
  const ar = nr / den, ai = ni / den, br = wm[0] - (ar * zm[0] - ai * zm[1]), bi = wm[1] - (ar * zm[1] + ai * zm[0]);
  const am = Math.hypot(ar, ai);
  const errs = zs.map((z, i) => Math.hypot(ws[i][0] - (ar * z[0] - ai * z[1] + br), ws[i][1] - (ar * z[1] + ai * z[0] + bi)) / am);
  return { n: LCC_N, phi_ref: LCC_PHI, a: [ar, ai], b: [br, bi], W, H,
    rms: Math.round(Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length)), max: Math.round(Math.max(...errs)), errs };
}
const outM = (z, lat) => 40075016.686 * Math.cos(rad(lat)) / (512 * Math.pow(2, z));
function modelMeta(M) {   // emprise (lon/lat) de la page + zooms utiles
  let w = 1e9, s = 1e9, e = -1e9, n = -1e9;
  for (let la = 30; la < 60; la += 0.1) for (let lo = -15; lo < 20; lo += 0.1) {
    const [x, y] = geoToPdf(M, la, lo);
    if (x >= 0 && y >= 0 && x <= M.W && y <= M.H) { w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la); }
  }
  if (w > e) throw new Error('Calage incohérent : la page ne tombe pas en Europe.');
  const mpp = 1 / Math.hypot(M.a[0], M.a[1]); let mz = 12;
  for (let z = 8; z <= 12; z++) if (outM(z, (s + n) / 2) <= mpp / 6) { mz = z; break; }
  return { bounds: [w - .05, s - .05, e + .05, n + .05], minzoom: 4, maxzoom: mz, tileSize: 512 };
}
