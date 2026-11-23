const Cap = window.Capacitor || {}, GeoPlugin = Cap.Plugins && Cap.Plugins.Geolocation;
const GS_MIN = 20;  // kt : en dessous la boussole commande, au-dessus la route GPS
let map, me, route = [], follow = true, trackUp = false, lastRefresh = 0;
const S = { gs: null, trk: null, hdgMag: null, hdgTrue: null, hdgTarget: null, lat: null, lon: null, altGps: null, hpa: null };
const mv = () => +$('in-mv').value || 0;
const norm = a => ((a % 360) + 360) % 360, dAng = (a, b) => ((a - b + 540) % 360) - 180, pad3 = a => String(Math.round(norm(a))).padStart(3, '0');
const baroAlt = (h, ref) => 145366.45 * (1 - Math.pow(h / ref, 0.190284));

// Télémétrie (texte) ; la carte est animée séparément dans frame()
function refresh() {
  const gps = S.gs != null && S.gs >= GS_MIN && S.trk != null;
  S.hdgTarget = gps ? S.trk : (S.hdgMag != null ? norm(S.hdgMag + mv()) : null);
  const trkMag = S.trk != null && S.gs >= 5 ? norm(S.trk - mv()) : null;
  $('t-gs').textContent = S.gs != null ? Math.round(S.gs) : '--';
  $('t-hdg').textContent = S.hdgMag != null ? pad3(S.hdgMag) : '---';
  $('t-trk').textContent = trkMag != null ? pad3(trkMag) : '---';
  const dr = trkMag != null && S.hdgMag != null ? Math.round(dAng(trkMag, S.hdgMag)) : null;
  $('t-drift').textContent = dr != null ? (dr > 0 ? '+' : '') + dr + '°' : '--';
  let alt = null, pa = null, lab = 'ALT GPS';
  if (S.hpa) { alt = baroAlt(S.hpa, +$('in-qnh').value || 1013.25); pa = baroAlt(S.hpa, 1013.25); lab = 'ALT QNH'; }
  else if (S.altGps != null) alt = S.altGps * 3.28084;
  $('t-alt-l').textContent = lab;
  $('t-alt').textContent = alt != null ? Math.round(alt) : '--';
  $('t-fl').textContent = pa != null ? 'FL' + String(Math.max(0, Math.round(pa / 100))).padStart(3, '0') : '---';
}
const throttled = () => { const t = Date.now(); if (t - lastRefresh > 100) { lastRefresh = t; refresh(); } };

// ---------- Carte GPU (MapLibre GL, tuiles Web Mercator 512 px) ----------
const EMPTY = { type: 'FeatureCollection', features: [] };
const line = c => ({ type: 'FeatureCollection', features: c.length > 1 ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: c } }] : [] });
let meta, trailC = [], fix = null, shownPos = null, lastFixLine = 0;
const geo = (id, data) => map.getSource(id).setData(data);

const BASE = location.origin + location.pathname.replace(/[^/]*$/, '');   // URL absolue (les workers n'acceptent pas les relatives)
function setOaci(tiles, m) {
  meta = m; $('hint').hidden = true;
  if (map.getLayer('oaci')) map.removeLayer('oaci');
  if (map.getSource('oaci')) map.removeSource('oaci');
  map.addSource('oaci', { type: 'raster', tileSize: m.tileSize, minzoom: m.minzoom, maxzoom: m.maxzoom, bounds: m.bounds, tiles: [tiles] });
  map.addLayer({ id: 'oaci', type: 'raster', source: 'oaci', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'airports');
  map.setMaxZoom(m.maxzoom + 2.5); map.fitBounds(m.bounds, { padding: 10, animate: false }); drawAirports();
}
async function loadActiveMap() {
  const it = Maps.active();
  if (it && it.model && PdfMap) return setOaci('pdfmap://{z}/{x}/{y}', Maps.metaFor(it));
  try { const m = await (await fetch('map/meta.json')).json(); if (m && m.bounds) return setOaci(BASE + 'map/{z}/{x}/{y}.webp', m); } catch { }
  meta = null; if (map.getLayer('oaci')) { map.removeLayer('oaci'); map.removeSource('oaci'); }
  $('hint').hidden = false;
}
function initMap() {
  map = new maplibregl.Map({ container: 'map', attributionControl: false, renderWorldCopies: false, fadeDuration: 0, maxTileCacheSize: 300,
    pitchWithRotate: false, dragRotate: false, center: [1.5, 46.5], zoom: 5,
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0f172a' } }] } });
  map.touchZoomRotate.disableRotation();
  map.on('load', () => {
    for (const id of ['airports', 'trail', 'ahead', 'route', 'routepts']) map.addSource(id, { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'airports', type: 'circle', source: 'airports', paint: { 'circle-radius': 7, 'circle-color': '#facc15', 'circle-opacity': .12, 'circle-stroke-color': '#facc15', 'circle-stroke-width': 1, 'circle-stroke-opacity': .7 } });
    map.addLayer({ id: 'trail', type: 'line', source: 'trail', paint: { 'line-color': '#22d3ee', 'line-width': 2 } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', paint: { 'line-color': '#e11d48', 'line-width': 3.5 } });
    map.addLayer({ id: 'routepts', type: 'circle', source: 'routepts', paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': '#e11d48', 'circle-stroke-width': 2 } });
    map.addLayer({ id: 'ahead', type: 'line', source: 'ahead', paint: { 'line-color': '#22d3ee', 'line-width': 3, 'line-dasharray': [2, 2] } });
    map.on('click', 'airports', e => { const f = e.features[0].properties;
      new maplibregl.Popup({ closeButton: false }).setLngLat(e.lngLat).setHTML(`<b>${f.icao}</b> ${f.name}<br>${f.elev || '?'} ft`).addTo(map); });
    const el = document.createElement('div');
    el.innerHTML = '<svg viewBox="-12 -12 24 24" width="40" height="40"><path d="M0-11 L8 9 L0 5 L-8 9Z" fill="#2563eb" stroke="#fff" stroke-width="2"/></svg>';
    me = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    loadActiveMap(); startSensors(); requestAnimationFrame(frame);
  });
  map.on('dragstart', () => { follow = false; $('btn-follow').classList.remove('on'); });
}
function drawAirports() {
  if (!map || !meta || !map.getSource('airports') || !AirDB.ready()) return;
  const [w, s, e, n] = meta.bounds;
  geo('airports', { type: 'FeatureCollection', features: AirDB.list().filter(a => a[3] >= w && a[3] <= e && a[2] >= s && a[2] <= n).map(a =>
    ({ type: 'Feature', properties: { icao: a[0], name: a[1], elev: a[4] }, geometry: { type: 'Point', coordinates: [a[3], a[2]] } })) });
}

// Boucle d'affichage 60 Hz : position extrapolée entre deux fixes GPS + cap lissé (comme les apps de navigation)
let lastT = 0;
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  if (S.hdgTarget != null) S.hdgTrue = S.hdgTrue == null ? S.hdgTarget : norm(S.hdgTrue + dAng(S.hdgTarget, S.hdgTrue) * Math.min(1, dt * 8));
  if (!fix) return;
  let pos = [fix.lat, fix.lon];
  if (fix.gs >= 5 && fix.trk != null) pos = destPoint(fix.lat, fix.lon, fix.trk, fix.gs / 3600 * Math.min(2.5, (t - fix.t) / 1000));
  shownPos = pos; const ll = [pos[1], pos[0]];
  me.setLngLat(ll).setRotation(S.hdgTrue || 0); if (!me._map) me.addTo(map);
  if (follow) map.jumpTo({ center: ll, bearing: trackUp && S.hdgTrue != null ? S.hdgTrue : 0,
    padding: { top: trackUp ? $('map').clientHeight * 0.35 : 0, bottom: 0, left: 0, right: 0 } });
}

// ---------- Capteurs ----------
function onGps(p) {
  if (!p) return; const c = p.coords;
  S.lat = c.latitude; S.lon = c.longitude; S.gs = c.speed != null ? c.speed * 1.94384 : null;
  S.trk = c.heading != null && !isNaN(c.heading) ? c.heading : null; S.altGps = c.altitude;
  fix = { lat: S.lat, lon: S.lon, gs: S.gs || 0, trk: S.trk, t: performance.now() };
  if (map && map.getSource('trail')) {
    trailC.push([S.lon, S.lat]); if (trailC.length > 3000) trailC.shift(); geo('trail', line(trailC));
    geo('ahead', S.trk != null && S.gs >= 5 ? line([[S.lon, S.lat], destPoint(S.lat, S.lon, S.trk, 5).reverse()]) : EMPTY);
  }
  refresh();
}
async function startSensors() {
  try {
    if (GeoPlugin) { await GeoPlugin.requestPermissions(); GeoPlugin.watchPosition({ enableHighAccuracy: true }, onGps); }
    else navigator.geolocation.watchPosition(onGps, null, { enableHighAccuracy: true });
  } catch (e) { $('t-trk').textContent = 'GPS ?'; }
  Sensors.startCompass(h => { S.hdgMag = h; throttled(); });
  Sensors.startBaro(h => { S.hpa = S.hpa == null ? h : S.hpa * 0.9 + h * 0.1; throttled(); });
}
$('btn-follow').onclick = () => { follow = !follow; $('btn-follow').classList.toggle('on', follow); };
$('btn-mode').onclick = () => { trackUp = !trackUp; $('btn-mode').textContent = trackUp ? 'Route↑' : 'Nord↑'; if (!trackUp && map) map.easeTo({ bearing: 0, padding: { top: 0 }, duration: 300 }); };
$('btn-zin').onclick = () => map && map.zoomIn(); $('btn-zout').onclick = () => map && map.zoomOut();
$('in-qnh').oninput = refresh; $('in-mv').oninput = refresh;

// ---------- Réseau : METAR/TAF, QNH auto ----------
const AWC = 'https://aviationweather.gov/api/data';
async function awc(kind, q) { try { const t = await (await fetch(`${AWC}/${kind}?${q}&format=json`)).text(); return t ? JSON.parse(t) : []; } catch { return []; } }
$('btn-qnh').onclick = async () => {
  const at = shownPos || (route[0] && route[0].ll);
  if (!at) { $('btn-qnh').textContent = 'GPS ?'; return; }
  const ms = await awc('metar', `bbox=${[at[0] - 1.5, at[1] - 1.5, at[0] + 1.5, at[1] + 1.5].map(v => v.toFixed(2)).join(',')}`);
  let best = null, bd = 1e9;
  for (const m of ms) { let a = +m.altim; if (!a) continue; if (a < 100) a *= 33.8639;
    const d = gcDistNm(at, [m.lat, m.lon]); if (d < bd) { bd = d; best = { icao: m.icaoId, q: Math.round(a) }; } }
  if (best) { $('in-qnh').value = best.q; $('btn-qnh').textContent = best.icao; refresh(); } else $('btn-qnh').textContent = 'hors ligne';
};

// ---------- Prévol ----------
async function planRoute() {
  const ids = $('in-route').value.toUpperCase().split(/[\s,>-]+/).filter(s => /^[A-Z]{4}$/.test(s));
  if (ids.length < 2) { $('out').textContent = 'Entre au moins 2 codes OACI (ex. LFBI LFBH).'; return; }
  $('out').textContent = 'Chargement…';
  const [metars, tafs] = await Promise.all([awc('metar', `ids=${ids.join(',')}`), awc('taf', `ids=${ids.join(',')}`)]);
  const by = (arr, k) => Object.fromEntries(arr.map(i => [i.icaoId, i[k]]));
  const pos = Object.fromEntries(metars.map(m => [m.icaoId, [m.lat, m.lon]])), raw = by(metars, 'rawOb'), taf = by(tafs, 'rawTAF');
  route = ids.map(id => { const a = AirDB.get(id); return { id, ll: a ? [a.lat, a.lon] : pos[id] }; }).filter(r => r.ll);
  const vp = +$('in-vp').value || 100, wd = +$('in-wd').value || 0, ws = +$('in-ws').value || 0;
  let html = '<table><tr><th>Branche</th><th>Rm</th><th>NM</th><th>GS</th><th>min</th></tr>', tot = 0, tt = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i].ll, b = route[i + 1].ll, tc = trueCourse(a, b), d = gcDistNm(a, b);
    const wca = Math.asin(Math.max(-1, Math.min(1, ws * Math.sin(rad(wd - tc)) / vp))), th = tc + wca * 180 / Math.PI;
    const gs = Math.sqrt(vp * vp - Math.pow(ws * Math.sin(rad(wd - tc)), 2)) - ws * Math.cos(rad(wd - tc)), t = gs > 0 ? d / gs * 60 : 0;
    tot += d; tt += t;
    html += `<tr><td>${route[i].id}→${route[i + 1].id}</td><td>${pad3(th - mv())}°</td><td>${d.toFixed(1)}</td><td>${Math.round(gs)}</td><td>${Math.round(t)}</td></tr>`;
  }
  html += `<tr><th>Total</th><td></td><td>${tot.toFixed(1)}</td><td></td><td>${Math.round(tt)}</td></tr></table>`;
  for (const r of route) html += `<h4>${r.id}${AirDB.get(r.id) ? ' ' + AirDB.get(r.id).name : ''}</h4><pre>${raw[r.id] || 'METAR indisponible'}\n${taf[r.id] || 'TAF indisponible'}</pre>`;
  $('out').innerHTML = html;
  if (map && map.getSource('route')) {
    const c = route.map(r => [r.ll[1], r.ll[0]]);
    geo('route', line(c));
    geo('routepts', { type: 'FeatureCollection', features: c.map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } })) });
    const lo = c.map(p => p[0]), la = c.map(p => p[1]);
    map.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]], { padding: 60, maxZoom: meta.maxzoom });
    follow = false; $('btn-follow').classList.remove('on'); }
}
$('btn-go').onclick = planRoute;

// ---------- Base aéro / AIRAC ----------
function renderAirac() { const s = AirDB.status(); $('airac').className = s.lvl; $('airac').textContent = '● ' + s.txt; }
$('btn-db').onclick = async () => { $('airac').textContent = 'Mise à jour…'; const ok = await AirDB.ensureFresh(true); renderAirac(); if (!ok) $('airac').textContent += ' (échec : réseau ?)'; drawAirports(); };
renderAirac(); AirDB.ensureFresh().then(() => { renderAirac(); drawAirports(); });

const PANELS = { map: 'maprot', prevol: 'prevol', maps: 'mapsui' };
document.querySelectorAll('.tab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b));
  for (const [t, id] of Object.entries(PANELS)) $(id).style.display = b.dataset.t === t ? 'block' : 'none';
  if (b.dataset.t === 'map') setTimeout(() => map && map.resize(), 50);
});
initMap();
