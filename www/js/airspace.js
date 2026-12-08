// Espaces aériens : affichage, détail au toucher, alertes en vol, coupe verticale, import des données (SIA, openAIP, OpenAIR).
const Air = (() => {
  const CFG = 'vfr.air.cfg.v1', FT = 3.28084, NM = 1852;
  const OAIP_URLS = ['https://storage.googleapis.com/29f98e10-a489-4c82-ae5e-489dbcd4912f/fr_asp.geojson', 'https://storage.googleapis.com/29f98e10-a489-4c82-ae5e-489dbcd4912f/fr_asp.json'];
  let cfg = { show: true, ceil: 11500, alerts: true, sound: false }; try { Object.assign(cfg, JSON.parse(localStorage.getItem(CFG) || '{}')); } catch { }
  let items = [], meta = null, map = null, altFn = () => null;
  const saveCfg = () => { try { localStorage.setItem(CFG, JSON.stringify(cfg)); } catch { } };

  // ---------- stockage (IndexedDB : trop gros pour localStorage) ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('vfr-air', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const idbGet = async k => { const db = await idb(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
  const idbSet = async (k, v) => { const db = await idb(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); };

  // ---------- géométrie ----------
  const inPoly = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const inBox = (b, x, y) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];
  const cat = it => ['R', 'D', 'P', 'TSA', 'TRA', 'HTZ', 'PROT', 'TFR', 'ALERT', 'WARN', 'GP', 'LOW', 'SPORT'].includes(it.t) ? 'R' : ['CTR', 'TMA', 'CTA', 'ATZ', 'MCTR', 'MTA', 'LTA', 'UTA'].includes(it.t) || /^[A-D]$/.test(it.c) ? 'C' : ['RMZ', 'TMZ', 'TIZ', 'TIA', 'MATZ'].includes(it.t) ? 'Z' : 'O';
  const lim = (v, r) => r === 'F' ? (v >= 99999 ? 'ILLIM.' : 'FL' + String(Math.round(v / 100)).padStart(3, '0')) : r === 'G' ? (v <= 0 ? 'SOL' : Math.round(v) + ' ft ASFC') : Math.round(v) + ' ft';
  const visible = it => cfg.show && it.lo <= cfg.ceil;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COL = { R: '#d32f2f', C: '#1565c0', Z: '#7b1fa2', O: '#757575' };

  function at(lat, lon, all) {   // espaces au-dessus d'un point
    const out = []; for (const it of items) if ((all || visible(it)) && inBox(it.b, lon, lat) && inPoly(it.p, lon, lat)) out.push(it);
    return out.sort((a, b) => a.lo - b.lo);
  }

  // ---------- couche de carte ----------
  function features() {
    return { type: 'FeatureCollection', features: items.filter(visible).map(it => ({ type: 'Feature', properties: { k: cat(it) }, geometry: { type: 'Polygon', coordinates: [it.p] } })) };
  }
  function refreshLayer() {
    if (!map || !map.getSource('asp')) return;
    map.getSource('asp').setData(features());
    const info = $('asp-sub'); if (info) info.textContent = items.length ? `${items.length} espaces · ${meta ? meta.src : ''}${meta && meta.cycle ? ' · cycle ' + meta.cycle : ''}${meta && meta.date ? ' · chargé le ' + new Date(meta.date).toLocaleDateString('fr-FR') : ''}` : 'Aucune donnée : télécharge ou importe un fichier';
  }
  function attach(m) {
    map = m;
    const before = map.getLayer('airports') ? 'airports' : undefined, kcol = ['match', ['get', 'k'], 'R', COL.R, 'C', COL.C, 'Z', COL.Z, COL.O];
    map.addSource('asp', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'asp-fill', type: 'fill', source: 'asp', paint: { 'fill-color': kcol, 'fill-opacity': ['match', ['get', 'k'], 'R', 0.10, 'C', 0.05, 'Z', 0.04, 0.03] } }, before);
    map.addLayer({ id: 'asp-line', type: 'line', source: 'asp', filter: ['!=', ['get', 'k'], 'Z'], paint: { 'line-color': kcol, 'line-width': ['match', ['get', 'k'], 'R', 1.8, 1.4], 'line-opacity': 0.85 } }, before);
    map.addLayer({ id: 'asp-linez', type: 'line', source: 'asp', filter: ['==', ['get', 'k'], 'Z'], paint: { 'line-color': COL.Z, 'line-width': 1.3, 'line-dasharray': [3, 2], 'line-opacity': 0.85 } }, before);
    map.on('click', e => {
      if (map.queryRenderedFeatures(e.point, { layers: ['airports'].filter(l => map.getLayer(l)) }).length) return;
      const hits = at(e.lngLat.lat, e.lngLat.lng); if (!hits.length) return;
      const html = hits.slice(0, 8).map(it => `<div style="margin:0 0 8px"><b style="color:${COL[cat(it)]}">${esc(it.t)}${it.c ? ' ' + it.c : ''}</b> ${esc(it.n)}<br><span style="font-size:12px">${lim(it.lo, it.loR)} → ${lim(it.hi, it.hiR)}</span>${it.h ? '<br><span style="font-size:11px;opacity:.75">' + esc(it.h) + '</span>' : ''}</div>`).join('') + (hits.length > 8 ? '<i>… et ' + (hits.length - 8) + ' autres</i>' : '');
      new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(e.lngLat).setHTML('<div style="color:#111;font:14px/1.35 Roboto,system-ui,sans-serif">' + html + '</div>').addTo(map);
    });
    refreshLayer();
  }

  // ---------- alertes en vol ----------
  const ALERT_T = ['R', 'D', 'P', 'TSA', 'TRA', 'RMZ', 'TMZ', 'HTZ', 'PROT', 'TFR', 'CTR', 'ATZ', 'ALERT', 'WARN', 'TIZ', 'TIA', 'MATZ'];
  const eligible = it => /^[A-D]$/.test(it.c) || ALERT_T.includes(it.t);
  let alertActive = new Map(), lastCheck = 0, actx = null;
  const vert = (it, alt) => alt == null || (alt + 500 >= it.lo && alt - 500 <= it.hi);
  function beep() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); [0, 0.28].forEach(d => { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(actx.destination); o.start(actx.currentTime + d); o.stop(actx.currentTime + d + 0.2); }); } catch { } }
  function evaluate(lat, lon, trk, gs, alt) {   // -> { inside: [...], soon: [{it, s}] } : testé maintenant puis à 1, 2 et 3 minutes sur la route actuelle
    const pts = [[lat, lon, 0]];
    if (gs >= 30 && trk != null) for (const s of [60, 120, 180]) { const q = AirParse.dest(lat, lon, trk, gs * 0.514444 * s); pts.push([q[0], q[1], s]); }
    const res = new Map();
    for (const it of items) {
      if (!eligible(it) || !vert(it, alt) || it.lo > cfg.ceil) continue;
      for (const [la, lo, s] of pts) if (inBox(it.b, lo, la) && inPoly(it.p, lo, la)) { res.set(it, s); break; }
    }
    const inside = [], soon = []; for (const [it, s] of res) (s === 0 ? inside : soon).push({ it, s });
    soon.sort((a, b) => a.s - b.s); return { inside, soon };
  }
  function check(lat, lon, trk, gs, alt) {
    const now = Date.now(); if (!cfg.alerts || !items.length || now - lastCheck < 2000) return; lastCheck = now;
    const r = evaluate(lat, lon, trk, gs, alt), banner = $('aspalert'); if (!banner) return;
    const cur = new Map(); r.inside.forEach(x => cur.set(x.it, 'inside')); r.soon.forEach(x => { if (!cur.has(x.it)) cur.set(x.it, 'soon'); });
    let fresh = false; for (const [it, l] of cur) { const was = alertActive.get(it); if (!was || (was === 'soon' && l === 'inside')) fresh = true; }
    alertActive = cur;
    if (!cur.size) { banner.hidden = true; return; }
    const line = x => `${esc(x.it.t)}${x.it.c ? ' ' + x.it.c : ''} ${esc(x.it.n)} · ${lim(x.it.lo, x.it.loR)}–${lim(x.it.hi, x.it.hiR)}`;
    const top = r.inside.length ? r.inside : r.soon, lvl = r.inside.length ? 'inside' : 'soon', rest = cur.size - Math.min(2, top.length);
    banner.dataset.l = lvl;
    banner.innerHTML = (lvl === 'inside' ? '<b>Dans :</b> ' : '<b>Dans ' + Math.round(top[0].s / 60) + ' min :</b> ') + top.slice(0, 2).map(line).join('<br>') + (rest > 0 ? `<br><span style="opacity:.85">+ ${rest} autre(s)</span>` : '');
    banner.hidden = false;
    if (fresh) { try { navigator.vibrate && navigator.vibrate([200, 100, 200]); } catch { } if (cfg.sound) beep(); }
  }

  // ---------- coupe verticale ----------
  async function terrain(samples) {
    const out = [];
    for (let i = 0; i < samples.length; i += 100) {
      const ch = samples.slice(i, i + 100), u = 'https://api.open-meteo.com/v1/elevation?latitude=' + ch.map(p => p[0].toFixed(4)).join(',') + '&longitude=' + ch.map(p => p[1].toFixed(4)).join(',');
      const j = await (await fetch(u)).json(); if (!j.elevation || j.elevation.length !== ch.length) throw new Error('relief indisponible'); out.push(...j.elevation.map(m => m * FT));
    }
    return out;
  }
  async function buildProfile(rt, altFt) {
    const legs = []; let total = 0;
    for (let i = 1; i < rt.length; i++) { const d = AirParse.dist(rt[i - 1].ll[0], rt[i - 1].ll[1], rt[i].ll[0], rt[i].ll[1]) / NM; legs.push({ a: rt[i - 1], b: rt[i], d, x0: total }); total += d; }
    const n = Math.min(160, Math.max(24, Math.round(total / 0.6))), S = [];
    for (let i = 0; i <= n; i++) { const x = total * i / n; let L = legs.find(l => x <= l.x0 + l.d + 1e-9) || legs[legs.length - 1], f = L.d ? (x - L.x0) / L.d : 0; S.push({ x, lat: L.a.ll[0] + (L.b.ll[0] - L.a.ll[0]) * f, lon: L.a.ll[1] + (L.b.ll[1] - L.a.ll[1]) * f }); }
    let ter = null, terr = ''; try { ter = await terrain(S.map(s => [s.lat, s.lon])); } catch (e) { terr = 'Relief indisponible (réseau) : seuls les espaces aériens sont tracés.'; }
    const seg = [];
    for (const it of items) {
      if (!visible(it) || it.lo > 19500) continue;
      let run = null;
      S.forEach((s, i) => {
        const inn = inBox(it.b, s.lon, s.lat) && inPoly(it.p, s.lon, s.lat);
        if (inn && !run) run = { i0: i };
        if (run && (!inn || i === S.length - 1)) { const i1 = inn ? i : i - 1, x0 = run.i0 > 0 ? (S[run.i0 - 1].x + S[run.i0].x) / 2 : S[0].x, x1 = i1 < S.length - 1 ? (S[i1].x + S[i1 + 1].x) / 2 : S[S.length - 1].x; seg.push({ it, x0, x1 }); run = null; }
      });
    }
    return { rt, legs, total, S, ter, terr, seg, altFt };
  }
  function renderProfile(P) {
    const W = 400, H = 300, L = 40, R = 8, T = 12, B = 34, w = W - L - R, h = H - T - B;
    const hiTer = P.ter ? Math.max(...P.ter) : 0;
    let ymax = Math.max((P.altFt || 3000) * 1.5, hiTer + 2000, 6000); ymax = Math.min(19500, Math.ceil(ymax / 1000) * 1000);
    const X = x => L + w * x / P.total, Y = v => T + h * (1 - Math.min(v, ymax) / ymax);
    let g = '';
    const step = ymax <= 8000 ? 1000 : ymax <= 12000 ? 2000 : 5000;
    for (let v = 0; v <= ymax; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" stroke-opacity=".13"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end" font-size="9" fill="currentColor" fill-opacity=".7">${v}</text>`;
    const conflicts = [];
    for (const s of P.seg.sort((a, b) => a.it.lo - b.it.lo)) {
      const k = cat(s.it), y0 = Y(Math.min(s.it.hi, ymax)), y1 = Y(Math.max(s.it.lo, 0)), x0 = X(s.x0), x1 = X(Math.max(s.x1, s.x0 + P.total * 0.004));
      const hit = P.altFt != null && P.altFt >= s.it.lo && P.altFt <= s.it.hi;
      g += `<rect x="${x0}" y="${y0}" width="${x1 - x0}" height="${Math.max(2, y1 - y0)}" fill="${COL[k]}" fill-opacity="${hit ? 0.3 : 0.15}" stroke="${COL[k]}" stroke-width="${hit ? 1.8 : 1}"/>`;
      if (x1 - x0 > 46) g += `<text x="${(x0 + x1) / 2}" y="${Math.min(y1 - 3, Math.max(y0 + 10, y0 + 10))}" text-anchor="middle" font-size="8.5" fill="${COL[k]}" font-weight="600">${esc(s.it.t + (s.it.c ? ' ' + s.it.c : ''))}</text>`;
      if (hit) conflicts.push(s);
    }
    if (P.ter) { let d = `M${X(0)},${Y(0)}`; P.S.forEach((s, i) => { d += ` L${X(s.x)},${Y(P.ter[i])}`; }); d += ` L${X(P.total)},${Y(0)} Z`; g += `<path d="${d}" fill="#8d6e63" fill-opacity=".55" stroke="#5d4037" stroke-width="1"/>`; }
    if (P.altFt != null) g += `<line x1="${L}" x2="${W - R}" y1="${Y(P.altFt)}" y2="${Y(P.altFt)}" stroke="#e53935" stroke-width="1.6" stroke-dasharray="6 3"/><text x="${W - R - 2}" y="${Y(P.altFt) - 3}" text-anchor="end" font-size="9" fill="#e53935" font-weight="700">${Math.round(P.altFt)} ft</text>`;
    let lastX = -99; const cum = [0]; P.legs.forEach(l => cum.push(l.x0 + l.d));
    P.rt.forEach((r, i) => { const x = X(cum[i]); g += `<line x1="${x}" x2="${x}" y1="${T + h}" y2="${T + h + 4}" stroke="currentColor"/>`; if (x - lastX > 30) { g += `<text x="${x}" y="${T + h + 15}" text-anchor="middle" font-size="9" fill="currentColor" font-weight="600">${esc((r.id || '').slice(0, 6))}</text>`; lastX = x; } });
    g += `<text x="${W - R}" y="${H - 4}" text-anchor="end" font-size="9" fill="currentColor" fill-opacity=".7">${Math.round(P.total)} NM</text>`;
    let notes = '';
    if (P.ter && P.altFt != null) { let m = 1e9, mx = 0; P.S.forEach((s, i) => { const c = P.altFt - P.ter[i]; if (c < m) { m = c; mx = s.x; } }); notes += `<p class="sup" style="color:${m < 500 ? '#e53935' : 'inherit'}">Marge mini sol : <b>${Math.round(m)} ft</b> à ${Math.round(mx)} NM${m < 0 ? ' — le relief dépasse ton altitude !' : m < 500 ? ' — marge faible' : ''}.</p>`; }
    if (conflicts.length) notes += '<div class="sup"><b>À ton altitude, tu traverses :</b><br>' + conflicts.map(s => `${esc(s.it.t)}${s.it.c ? ' ' + s.it.c : ''} ${esc(s.it.n)} · ${lim(s.it.lo, s.it.loR)}–${lim(s.it.hi, s.it.hiR)} · de ${Math.round(s.x0)} à ${Math.round(s.x1)} NM`).join('<br>') + '</div>';
    else if (P.altFt != null) notes += '<p class="sup">Aucun espace aérien (sous le plafond d’affichage choisi) ne coupe ton altitude sur cette route.</p>';
    if (!items.length) notes += '<p class="sup">Aucune donnée d’espaces aériens : importe-les dans Réglages.</p>';
    if (P.terr) notes += `<p class="sup">${esc(P.terr)}</p>`;
    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;color:var(--md-on-surface,#222)" role="img" aria-label="Coupe verticale de la route">${g}</svg>${notes}`;
  }
  async function openProfile(rt, altFt) {
    const ov = $('profui'), body = $('prof-body'); ov.hidden = false;
    rt = (rt || []).filter(r => r.ll); if (rt.length < 2) { body.innerHTML = '<p class="empty">Prépare d’abord une route (au moins 2 points) dans Prévol.</p>'; return; }
    body.innerHTML = '<p class="sup">Calcul de la coupe…</p>';
    try { body.innerHTML = renderProfile(await buildProfile(rt, altFt)); } catch (e) { body.innerHTML = '<p class="empty">Coupe impossible : ' + esc(e.message || e) + '</p>'; }
  }

  // ---------- données : import et téléchargement ----------
  async function adopt(r, src, name) {
    if (r.airspaces && r.airspaces.length) { items = r.airspaces; meta = { src, cycle: r.cycle || '', date: Date.now(), file: name || '' }; await idbSet('air', { items, meta }); }
    let extra = '';
    if (r.aerodromes && Object.keys(r.aerodromes).length) { AirDB.setSia({ cycle: r.cycle, ad: r.aerodromes }); extra = ` · ${Object.keys(r.aerodromes).length} terrains SIA (${r.counts.rwy} pistes, ${r.counts.frLinked} fréquences)`; if (typeof drawAirports === 'function') drawAirports(); }
    refreshLayer(); return `${r.airspaces ? r.airspaces.length : 0} espaces aériens importés${extra}`;
  }
  async function importFile() {
    const msg = $('asp-msg'); msg.textContent = 'Choisis le fichier…';
    try {
      const f = await PdfMap.pick({ type: 'bin' }); msg.textContent = 'Lecture de ' + f.name + '…';
      const bytes = new Uint8Array(b64buf(f.b64)); await new Promise(r => setTimeout(r, 30));
      const r = await AirParse.parseAny(bytes, f.name), nb = (r.airspaces || []).length;
      if (!nb && !(r.aerodromes && Object.keys(r.aerodromes).length)) throw new Error('aucun espace aérien trouvé dans ce fichier' + (r.counts ? ' (' + JSON.stringify(r.counts) + ')' : ''));
      msg.textContent = await adopt(r, r.kind === 'aixm' ? 'SIA (AIXM 4.5)' : r.kind === 'openair' ? 'OpenAIR' : 'GeoJSON', f.name);
    } catch (e) { msg.textContent = /annul/i.test(e.message || '') ? '' : 'Import impossible : ' + (e.message || e); }
  }
  async function download() {
    const msg = $('asp-msg'); msg.textContent = 'Téléchargement openAIP…'; let last = '';
    for (const u of OAIP_URLS) {
      try { const r = await fetch(u); if (!r.ok) { last = 'HTTP ' + r.status; continue; } const j = await r.json(); const items2 = AirParse.parseGeoJson(j); if (!items2.length) { last = 'fichier vide'; continue; } msg.textContent = await adopt({ airspaces: items2 }, 'openAIP', ''); return; }
      catch (e) { last = e.message || String(e); }
    }
    msg.textContent = 'Téléchargement impossible (' + last + '). Importe plutôt un fichier : export AIXM du SIA ou OpenAIR.';
  }

  // ---------- réglages ----------
  function bindUi() {
    const sw = (id, key, fn) => { const e = $(id); if (!e) return; e.checked = !!cfg[key]; e.onchange = () => { cfg[key] = e.checked; saveCfg(); fn && fn(); }; };
    sw('sw-asp', 'show', refreshLayer); sw('sw-aspalert', 'alerts', () => { if (!cfg.alerts && $('aspalert')) $('aspalert').hidden = true; }); sw('sw-aspsound', 'sound', () => { if (cfg.sound) beep(); });
    const sel = $('sel-ceil'); if (sel) { sel.value = String(cfg.ceil); sel.onchange = () => { cfg.ceil = +sel.value; saveCfg(); refreshLayer(); }; }
    if ($('btn-asp-dl')) $('btn-asp-dl').onclick = download; if ($('btn-asp-imp')) $('btn-asp-imp').onclick = importFile;
    if ($('btn-prof')) $('btn-prof').onclick = () => openProfile(window.route || (typeof route !== 'undefined' ? route : []), (+$('in-alt').value || 3500));
    if ($('prof-close')) $('prof-close').onclick = () => { $('profui').hidden = true; };
  }
  async function load() { try { const d = await idbGet('air'); if (d && d.items) { items = d.items; meta = d.meta; } } catch { } refreshLayer(); }
  return { attach, load, bindUi, check, at, evaluate, setAlt: f => { altFn = f; }, openProfile, buildProfile, renderProfile, count: () => items.length, _set: (it, m) => { items = it; meta = m; }, cfg, lim };
})();
