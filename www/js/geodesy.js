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
  if (M.inv) return [M.inv[0] * lon + M.inv[1] * lat + M.inv[2], M.inv[3] * lon + M.inv[4] * lat + M.inv[5]];   // modèle affine (VAC géoréférencée par ses graduations)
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
function lccInv(X, Y, n = LCC_N, phi = LCC_PHI) {   // plan Lambert (m) -> [lat, lon]
  const rho0 = lccRho0(n, phi), dy = rho0 - Y, rho = Math.hypot(X, dy), th = Math.atan2(X, dy);
  const t = lccT(rad(phi)) * Math.pow(rho / rho0, 1 / n); let p = Math.PI / 2 - 2 * Math.atan(t);
  for (let i = 0; i < 8; i++) { const s = Math.sin(p); p = Math.PI / 2 - 2 * Math.atan(t * Math.pow((1 - WGS_E * s) / (1 + WGS_E * s), WGS_E / 2)); }
  return [p * 180 / Math.PI, th / n * 180 / Math.PI];
}
function pdfToGeo(M, x, y) {   // point PDF -> [lat, lon]
  if (M.aff) return [M.aff[3] * x + M.aff[4] * y + M.aff[5], M.aff[0] * x + M.aff[1] * y + M.aff[2]];
  const ar = M.a[0], ai = M.a[1], d = ar * ar + ai * ai, wr = x - M.b[0], wi = y - M.b[1];
  return lccInv((wr * ar + wi * ai) / d, -((wi * ar - wr * ai) / d));
}
function modelMeta(M) {   // emprise (lon/lat) de la page + zooms utiles (grande carte OACI comme petite VAC)
  const pts = [];
  const [kx0, ky0, kx1, ky1] = M.clip || [0, 0, M.W, M.H], kw = kx1 - kx0, kh = ky1 - ky0;   // seul le cadre de la carte compte
  for (let i = 0; i <= 4; i++) for (const [x, y] of [[kx0 + kw * i / 4, ky0], [kx0 + kw * i / 4, ky1], [kx0, ky0 + kh * i / 4], [kx1, ky0 + kh * i / 4]]) pts.push(pdfToGeo(M, x, y));
  const la = pts.map(p => p[0]), lo = pts.map(p => p[1]), s = Math.min(...la), n = Math.max(...la), w = Math.min(...lo), e = Math.max(...lo);
  if (![s, n, w, e].every(isFinite) || s < 30 || n > 75 || w < -30 || e > 45) throw new Error('Calage incohérent : la page ne tombe pas en Europe.');
  const mpp = M.mpp || 1 / Math.hypot(M.a[0], M.a[1]), span = Math.max(e - w, 1e-6);
  const minzoom = Math.max(0, Math.min(12, Math.floor(Math.log2(360 / span)) - 1)); let mz = 18;
  for (let z = minzoom + 1; z <= 18; z++) if (outM(z, (s + n) / 2) <= mpp / 6) { mz = z; break; }   // 6 px par point PDF au maximum
  const pad = span * 0.01;
  return { bounds: [w - pad, s - pad, e + pad, n + pad], minzoom, maxzoom: Math.max(mz, minzoom + 1), tileSize: 512 };
}

// Accès aux plugins natifs Capacitor : registerPlugin (si capacitor.js est chargé) ou, à défaut, ponts natifs bruts
const isNative = () => { const C = window.Capacitor; return !!C && ((C.isNativePlatform && C.isNativePlatform()) || (C.getPlatform && C.getPlatform() !== 'web') || !!C.nativePromise); };
function nativeProxy(name, C) {
  return new Proxy({}, { get: (_, m) => {
    if (m === 'then') return undefined;
    if (m === 'addListener') return (ev, cb) => Promise.resolve((C.addListener && C.addListener(name, ev, cb)) || { remove() { } });
    if (m === 'watchPosition') return (opts, cb) => Promise.resolve(C.nativeCallback(name, 'watchPosition', opts || {}, (d, e) => cb(d, e)));
    return opts => C.nativePromise(name, m, opts || {});
  } });
}
function plug(name) {
  const C = window.Capacitor; if (!isNative()) return null;
  if (C.registerPlugin) { try { return C.registerPlugin(name); } catch { } }
  if (C.Plugins && C.Plugins[name]) return C.Plugins[name];
  return C.nativePromise ? nativeProxy(name, C) : null;
}
const pluginAvailable = n => { const C = window.Capacitor; if (!C) return false; if (C.isPluginAvailable) { try { return !!C.isPluginAvailable(n); } catch { } } return !!(C.PluginHeaders || []).some(h => h.name === n); };
const pt = (lon, lat) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } });
const fc = f => ({ type: 'FeatureCollection', features: f });
function circleRing(lat, lon, meters) {   // anneau [lon, lat] d'un cercle
  const c = []; for (let i = 0; i <= 48; i++) { const p = destPoint(lat, lon, i * 7.5, Math.max(meters, 5) / 1852); c.push([p[1], p[0]]); }
  return c;
}
function circlePoly(lat, lon, meters) {   // cercle de précision GPS
  return fc([{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circleRing(lat, lon, meters)] } }]);
}

// ---- Icônes Material (24 px) ----
const ICONS = {
  map: 'M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM15 19l-6-2.11V5l6 2.11V19z',
  flight: 'M21 16v-2l-8-5V3.5c0-.83-.67-1.5-1.5-1.5S10 2.67 10 3.5V9l-8 5v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5l8 2.5z',
  fit_screen: 'M17 4h3c1.1 0 2 .9 2 2v2h-2V6h-3V4zM4 8V6h3V4H4c-1.1 0-2 .9-2 2v2h2zm16 8v2h-3v2h3c1.1 0 2-.9 2-2v-2h-2zM7 18H4v-2H2v2c0 1.1.9 2 2 2h3v-2zM18 8H6v8h12V8z',
  layers: 'M11.99 18.54l-7.37-5.73L3 14.07l9 7 9-7-1.63-1.27-7.38 5.74zM12 16l7.36-5.73L21 9l-9-7-9 7 1.63 1.27L12 16z',
  settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  my_location: 'M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm8.94 3A8.994 8.994 0 0 0 13 3.06V1h-2v2.06A8.994 8.994 0 0 0 3.06 11H1v2h2.06A8.994 8.994 0 0 0 11 20.94V23h2v-2.06A8.994 8.994 0 0 0 20.94 13H23v-2h-2.06zM12 19c-3.87 0-7-3.13-7-7s3.13-7 7-7 7 3.13 7 7-3.13 7-7 7z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z', remove: 'M19 13H5v-2h14v2z',
  north: 'M5 9l1.41 1.41L11 5.83V22h2V5.83l4.59 4.59L19 9l-7-7-7 7z', navigation: 'M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z',
  refresh: 'M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  warning: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
  upload: 'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11zM8 15.01l1.41 1.41L11 14.84V19h2v-4.16l1.59 1.59L16 15.01 12.01 11 8 15.01z',
  pdf: 'M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm-1 7V3.5L18.5 9H13z'
};
const svgIcon = n => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
const initIcons = () => document.querySelectorAll('i[data-i]').forEach(e => { e.innerHTML = svgIcon(e.dataset.i); });
initIcons();

// Modèle d'une VAC géoréférencée automatiquement : relation affine (lon, lat) = f(x, y) fournie par VacGeo, et son inverse pour le moteur de tuiles
function affineModel(info, W, H) {
  const [a, b, c, d, e, f] = info.coef, det = a * e - b * d;
  if (!isFinite(det) || Math.abs(det) < 1e-18) throw new Error('transformation non inversible');
  return { type: 'affine', aff: info.coef, inv: [e / det, -b / det, (b * f - c * e) / det, -d / det, a / det, (c * d - a * f) / det], mpp: (info.ex + info.ey) / 2, W, H,
    clip: info.cadre, rms: Math.round(info.rms * 10) / 10, max: Math.round(info.max * 10) / 10, auto: true, rotation: info.rotation };
}
