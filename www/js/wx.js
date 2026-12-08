// Météo avancée : SIGMET sur la carte (aviationweather.gov) et tableau des vents en altitude sur 24 h (Open-Meteo).
const Wx = (() => {
  const CFG = 'vfr.wx2.cfg.v1', CACHE = 'vfr.sigmet.v1', URL_SIG = 'https://aviationweather.gov/api/data/isigmet?format=json';
  let cfg = { sigmet: false }; try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG) || '{}')); } catch { }
  let map = null, feats = [], timer = 0;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const HAZ = { TS: 'Orages', TURB: 'Turbulence', ICE: 'Givrage', MTW: 'Ondes orographiques', VA: 'Cendres volcaniques', TC: 'Cyclone tropical', DS: 'Tempête de poussière', SS: 'Tempête de sable', RDOACT: 'Radioactivité', GR: 'Grêle', FZRA: 'Pluie verglaçante', WS: 'Cisaillement', IFR: 'Conditions IFR', SFC_WIND: 'Vent de surface fort', SFC_VIS: 'Visibilité réduite', OTHER: 'Autre' };
  const QUAL = { SEV: 'forte', MOD: 'modérée', EMBD: 'noyée', OBSC: 'masquée', FRQ: 'fréquente', ISOL: 'isolée', OCNL: 'occasionnelle' };
  const ts = v => { if (v == null) return NaN; if (typeof v === 'number') return v < 1e11 ? v * 1000 : v; const t = Date.parse(v); return isNaN(t) ? NaN : t; };
  const utc = t => isNaN(t) ? '?' : new Date(t).toISOString().slice(5, 16).replace('T', ' ') + 'Z';

  function parseSigmets(j, now) {   // -> entités GeoJSON valides actuellement, au-dessus de l'Europe
    const out = [];
    for (const s of Array.isArray(j) ? j : []) {
      const raw = s.coords || s.geom || []; const ring = raw.map(c => Array.isArray(c) ? [+c[0], +c[1]] : [+(c.lon != null ? c.lon : c.lng), +c.lat]).filter(c => isFinite(c[0]) && isFinite(c[1]));
      if (ring.length < 3) continue;
      const a = ts(s.validTimeFrom), b = ts(s.validTimeTo); if ((!isNaN(a) && a > now + 6 * 3600e3) || (!isNaN(b) && b < now)) continue;
      const xs = ring.map(c => c[0]), ys = ring.map(c => c[1]); if (Math.max(...xs) < -35 || Math.min(...xs) > 50 || Math.max(...ys) < 28 || Math.min(...ys) > 75) continue;
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]);
      out.push({ type: 'Feature', properties: { haz: s.hazard || 'OTHER', q: s.qualifier || '', fir: s.firName || s.firId || s.icaoId || '', id: s.seriesId || '', from: a, to: b, base: s.base, top: s.top, raw: String(s.rawSigmet || s.rawText || '').slice(0, 600) }, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    return out;
  }
  function popupHtml(p) {
    const lv = (p.base != null || p.top != null) ? `<br>Niveaux : ${p.base != null ? Math.round(p.base) + ' ft' : 'sol'} → ${p.top != null ? Math.round(p.top) + ' ft' : '?'}` : '';
    return `<div style="color:#111;font:14px/1.35 Roboto,system-ui,sans-serif"><b style="color:#e65100">SIGMET ${esc(HAZ[p.haz] || p.haz)}${p.q ? ' ' + esc(QUAL[p.q] || p.q) : ''}</b><br>${esc(p.fir)} ${esc(p.id)}<br>Valide du ${utc(p.from)} au ${utc(p.to)}${lv}<div style="margin-top:6px;font-size:11px;opacity:.75;white-space:pre-wrap">${esc(p.raw)}</div></div>`;
  }
  function draw() { const src = map && map.getSource('sigmet'); if (src) src.setData({ type: 'FeatureCollection', features: cfg.sigmet ? feats : [] }); const e = $('sigmet-sub'); if (e) e.textContent = !cfg.sigmet ? 'Désactivé' : feats.length ? feats.length + ' SIGMET en vigueur sur l’Europe' : 'Aucun SIGMET en vigueur sur l’Europe'; }
  async function refresh() {
    if (!cfg.sigmet) { draw(); return; }
    try { const j = await (await fetch(URL_SIG)).json(); feats = parseSigmets(j, Date.now()); try { localStorage.setItem(CACHE, JSON.stringify({ t: Date.now(), j })); } catch { } }
    catch { try { const c = JSON.parse(localStorage.getItem(CACHE)); if (c) feats = parseSigmets(c.j, Date.now()); } catch { } }
    draw();
  }
  function attach(m) {
    map = m; const before = map.getLayer('airports') ? 'airports' : undefined;
    map.addSource('sigmet', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'sigmet-fill', type: 'fill', source: 'sigmet', paint: { 'fill-color': '#ef6c00', 'fill-opacity': 0.13 } }, before);
    map.addLayer({ id: 'sigmet-line', type: 'line', source: 'sigmet', paint: { 'line-color': '#e65100', 'line-width': 2, 'line-dasharray': [4, 2] } }, before);
    map.on('click', 'sigmet-fill', e => { if (map.queryRenderedFeatures(e.point, { layers: ['airports'].filter(l => map.getLayer(l)) }).length) return; const f = e.features && e.features[0]; if (f) new maplibregl.Popup({ maxWidth: '320px' }).setLngLat(e.lngLat).setHTML(popupHtml(f.properties)).addTo(map); });
    setTimeout(refresh, 3000); clearInterval(timer); timer = setInterval(refresh, 15 * 60e3);
  }

  // ---------- vents en altitude ----------
  const ALTS = [1000, 2000, 3000, 4000, 5000, 6500, 8000, 10000, 12000, 15000, 18000];
  const colour = s => s < 10 ? '' : s < 20 ? '#fff59d' : s < 30 ? '#ffcc80' : s < 40 ? '#ef9a9a' : '#e57373';
  function windGrid(res, start, hours, step) {   // -> { cols: [t…], rows: [{ alt, cells: [{ dir, spd }|null] }] }
    const cols = []; for (let h = 0; h <= hours; h += step) cols.push(start + h * 3600e3);
    const ground = (res.elevation || 0) / 0.3048;
    return { cols, ground, rows: ALTS.map(alt => ({ alt, cells: cols.map(t => alt < ground + 100 ? null : Winds.windAt(res, t, alt)) })) };
  }
  function renderGrid(G, where) {
    const hh = t => new Date(t).toISOString().slice(11, 13) + 'Z', fl = a => a >= 5000 ? 'FL' + String(a / 100).padStart(3, '0') : a + ' ft';
    let h = `<p class="sup">${esc(where)} · vent en degrés vrais / nœuds, d’où il vient</p><div style="overflow-x:auto"><table class="log" style="min-width:100%"><tr><th>Alt.</th>` + G.cols.map(t => `<th>${hh(t)}</th>`).join('') + '</tr>';
    for (const r of G.rows.slice().reverse()) h += `<tr><th>${fl(r.alt)}</th>` + r.cells.map(c => c ? `<td style="background:${colour(c.spd)};color:${c.spd >= 10 ? '#111' : 'inherit'};white-space:nowrap">${String(Math.round(c.dir / 10) * 10 % 360 || 360).padStart(3, '0')}/${Math.round(c.spd)}</td>` : '<td style="opacity:.4">sol</td>').join('') + '</tr>';
    return h + '</table></div><p class="sup">Prévision Open-Meteo (modèle météo, pas un document officiel). Cases « sol » : altitude sous le relief.</p>';
  }
  async function openWinds(lat, lon, label) {
    const ov = $('windui'), body = $('wind-body'); ov.hidden = false; body.innerHTML = '<p class="sup">Chargement…</p>';
    try {
      const res = await Winds.point(lat, lon), now = Date.now(), t0 = Date.parse(res.hourly.time[0] + 'Z'), start = t0 + Math.floor((now - t0) / 3600e3) * 3600e3;
      body.innerHTML = renderGrid(windGrid(res, start, 24, 3), label || `${lat.toFixed(2)}° ${lon.toFixed(2)}°`);
    } catch (e) { body.innerHTML = '<p class="empty">Prévision indisponible : ' + esc(e.message || e) + ' (réseau nécessaire).</p>'; }
  }
  function bindUi() {
    const sw = $('sw-sigmet'); if (sw) { sw.checked = cfg.sigmet; sw.onchange = () => { cfg.sigmet = sw.checked; try { localStorage.setItem(CFG, JSON.stringify(cfg)); } catch { } refresh(); }; }
    if ($('wind-close')) $('wind-close').onclick = () => { $('windui').hidden = true; };
    if ($('btn-wintem')) $('btn-wintem').onclick = () => {
      const rt = (typeof route !== 'undefined' ? route : []).filter(r => r.ll);
      if (rt.length) { const a = rt[0].ll, b = rt[rt.length - 1].ll; openWinds((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 'Milieu de ta route'); }
      else { const c = map.getCenter(); openWinds(c.lat, c.lng, 'Centre de la carte'); }
    };
    draw();
  }
  return { attach, bindUi, openWinds, parseSigmets, windGrid, renderGrid, refresh };
})();
