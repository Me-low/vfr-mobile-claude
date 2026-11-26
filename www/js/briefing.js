// Briefing : NOTAM chargés depuis le téléphone (SOFIA) ou importés depuis le briefing PC ; zones sur la carte ; mémorisé pour l'hors ligne
const Briefing = (() => {
  const KEY = 'vfr.briefing'; let B = null, showZones = true; const show = new Set(['CRITIQUE', 'IMPORTANT']);
  try { B = JSON.parse(localStorage.getItem(KEY)); } catch { }
  if (B && !Array.isArray(B.notams)) B = null;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(B)); } catch { status('Briefing trop volumineux pour être mémorisé.'); } };
  const status = t => { $('nb-status').textContent = t; };
  const fmt = iso => { const d = new Date(iso); if (isNaN(d)) return '?'; const p = n => String(n).padStart(2, '0'); return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`; };
  $('nb-start').value = new Date().toISOString().slice(0, 16);

  function ringOf(g) {   // contour d'une zone : cercle ou polygone -> anneau [lon, lat]
    if (!g) return null;
    if (g.type === 'circle' && g.center && g.radius_m > 0) return circleRing(g.center[0], g.center[1], g.radius_m);
    const pts = g.coords || (g.rings && g.rings[0]); if (!pts || pts.length < 3) return null;
    const r = pts.map(p => [p[1], p[0]]); if (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) r.push(r[0]); return r;
  }
  function drawMap() {
    if (typeof map === 'undefined' || !map || !map.getSource || !map.getSource('bzones')) return;
    const zf = [], pf = [];
    if (B) {
      if (showZones) for (const z of B.zones || []) { const ring = z.visible === false ? null : ringOf(z.geometry); if (!ring) continue;
        zf.push({ type: 'Feature', properties: { status: z.status, name: z.name, sub: `${z.limits || ''} · ${z.status_label || z.status}${z.why ? ' — ' + z.why : ''}` }, geometry: { type: 'Polygon', coordinates: [ring] } }); }
      for (const n of B.notams) if (n.lat != null && n.lon != null && n.categorie !== 'INFO' && !(n.zones_n > 0)) pf.push({ type: 'Feature', properties: { cat: n.categorie, name: `${n.lieu} · ${n.sujet}`, sub: n.explication || '' }, geometry: { type: 'Point', coordinates: [n.lon, n.lat] } });
    }
    geo('bzones', fc(zf)); geo('bpts', fc(pf));
    if (B && B.route_points && B.route_points.length > 1 && !(typeof route !== 'undefined' && route.length)) {
      const c = B.route_points.filter(p => p.coords).map(p => [p.coords[1], p.coords[0]]);
      geo('route', line(c)); geo('routepts', fc(c.map(p => pt(p[0], p[1]))));
    }
  }

  function render() {
    const out = $('brief-out');
    if (!B) { out.innerHTML = '<p class="empty">Aucun briefing. Charge les NOTAM de ta route, ou importe le briefing préparé sur le PC.</p>'; return; }
    const cnt = { CRITIQUE: 0, IMPORTANT: 0, INFO: 0 }; B.notams.forEach(n => { cnt[n.categorie] = (cnt[n.categorie] || 0) + 1; });
    let h = `<div class="card"><div class="sumline">${esc(B.depart)} → ${esc(B.arrivee)}</div>
      <div class="sup">Fenêtre ${fmt(B.win_start)} → ${fmt(B.win_end)} UTC · altitude ${esc(B.altitude_vol)} ft · ${B.source === 'pc' ? 'briefing PC' : 'téléphone (SOFIA)'} · généré ${fmt(B.generated)} UTC</div>
      <div><span class="chipsev CRITIQUE">${cnt.CRITIQUE} critique(s)</span><span class="chipsev IMPORTANT">${cnt.IMPORTANT} important(s)</span><span class="chipsev">${cnt.INFO} info</span></div>
      ${B.source === 'phone' ? '<div class="sup" style="margin-top:8px">Classement par règles fixes. Les SUP AIP (PDF) et l’analyse par IA sont disponibles via l’import du briefing PC.</div>' : ''}
      <button class="btn text" data-act="clear" style="margin-top:4px">Effacer</button></div>
      <div class="filters">${['CRITIQUE', 'IMPORTANT', 'INFO'].map(c => `<button class="filt ${show.has(c) ? 'on' : ''}" data-f="${c}">${c[0] + c.slice(1).toLowerCase()}</button>`).join('')}</div>`;
    const zs = B.zones || [];
    if (zs.length) h += `<div class="card"><div class="li"><div class="title">Zones (${zs.filter(z => z.visible !== false).length} sur ton vol)</div>
      <label class="sw"><input id="sw-zones" type="checkbox" ${showZones ? 'checked' : ''}><span></span></label></div>
      ${zs.map(z => `<div class="zrow" style="${z.visible === false ? 'opacity:.55' : ''}"><span class="dot ${esc(z.status)}"></span><div><b>${esc(z.name)}</b> · ${esc(z.limits || '')}<br><span class="sup">${esc(z.status_label || z.status)}${z.visible === false ? ' · masquée : ' + esc(z.hidden_reason) : ''}</span></div></div>`).join('')}</div>`;
    const wx = Object.entries(B.meteo || {}).filter(([, w]) => w && (w.metar || w.taf));
    if (wx.length) h += `<div class="card"><div class="title">Météo du briefing PC</div>${wx.map(([k, w]) => `<div class="sup" style="margin-top:10px"><b>${esc(k)}</b> ${esc(w.name || '')}</div><pre style="white-space:pre-wrap;font:12px/18px ui-monospace,monospace;margin:0">${esc(w.metar || '')}\n${esc(w.taf || '')}</pre>`).join('')}</div>`;
    for (const n of B.notams) {
      if (!show.has(n.categorie)) continue;
      const det = [n.valide && `<div class="sup">Validité : ${esc(n.valide)}${n.horaires ? ' · horaires (D) : ' + esc(n.horaires) : ''}</div>`, n.fl_range && `<div class="sup">Niveaux : ${esc(n.fl_range)}</div>`,
        n.creneau && `<div class="sup">${esc(n.creneau)}</div>`, (n.freq_changes || []).length && `<div class="sup">Fréquences : ${esc(n.freq_changes.join(' ; '))}</div>`,
        (n.contacts || []).length && `<div class="sup">Contacts : ${esc(n.contacts.map(c => [c.org, c.freq].filter(Boolean).join(' ')).join(' ; '))}</div>`,
        n.sup_aip_num && `<div class="sup">SUP AIP ${esc(n.sup_aip_num)}${(n.sup_extraits || []).length ? ' : ' + esc(n.sup_extraits.join(' / ')) : ''}</div>`, `<pre>${esc(n.texte)}</pre>`].filter(Boolean).join('');
      h += `<div class="card nt ${esc(n.categorie)}" data-id="${esc(n.id)}"><div class="hd"><span class="chipsev ${esc(n.categorie)}">${esc(n.categorie)}</span><b>${esc(n.nom_complet || n.lieu)} · ${esc(n.sujet)}</b></div>
        <div class="why">${esc(n.explication)}${n.impact && n.impact !== n.explication ? '<br><span class="sup">' + esc(n.impact) + '</span>' : ''}</div><div class="det">${det}</div></div>`;
    }
    out.innerHTML = h;
  }

  async function load() {
    const ids = $('in-route').value.toUpperCase().split(/[\s,>-]+/).filter(s => /^[A-Z]{4}$/.test(s));
    if (ids.length < 2) return status('Renseigne ta route dans l’onglet Prévol (au moins 2 codes OACI).');
    const sv = $('nb-start').value, start = sv ? new Date(sv + ':00Z') : new Date(); if (isNaN(start)) return status('Date de départ illisible.');
    const duree = parseInt($('nb-dur').value, 10) || 0; if (duree <= 0 || duree % 100 >= 60) return status('Durée invalide : format HHMM (ex. 0130 pour 1 h 30).');
    const altVol = +$('nb-alt').value || 3500, flMax = +$('nb-flmax').value || 115;
    status('Connexion à SOFIA…'); $('btn-notam').disabled = true;
    try {
      const pib = await NOTAM.fetchPib(ids, start, duree, 0, flMax, 15, 30);
      const routePoints = ids.map(id => { const a = AirDB.get(id); return a ? { label: id, coords: [a.lat, a.lon] } : null; }).filter(Boolean);
      B = NOTAM.build(pib, { start, duree, dep: ids[0], arr: ids[ids.length - 1], altVol, flMax, routePoints });
      save(); render(); drawMap(); status(`${B.notams.length} NOTAM concernant ton vol (${B.total} reçus).`);
    } catch (e) { status('Échec : ' + (e.message || e) + (B ? ' Le dernier briefing enregistré reste disponible.' : '')); }
    finally { $('btn-notam').disabled = false; }
  }
  async function importPc() {
    const P = plug('PdfMap'); if (!P) return status('Module natif indisponible : ouvre Réglages > Diagnostic.');
    try {
      const r = await P.pick({ type: 'json' }), j = JSON.parse(r.text);
      if (!j || !Array.isArray(j.notams)) throw new Error('Fichier non reconnu : exporte-le depuis l’appli PC (adresse /api/export-mobile).');
      B = Object.assign({ version: 1, zones: [], meteo: {}, route_points: [], altitude_vol: '?', generated: new Date().toISOString() }, j, { source: 'pc' });
      B.notams = B.notams.map(n => Object.assign({ categorie: 'IMPORTANT', texte: '', explication: n.raison || '' }, n));
      save(); render(); drawMap(); status(`Briefing PC importé : ${B.notams.length} NOTAM, ${(B.zones || []).length} zone(s).`);
    } catch (e) { if (!/annul/i.test(e.message || '')) status('Import impossible : ' + (e.message || e)); }
  }

  $('btn-notam').onclick = load; $('btn-bimport').onclick = importPc;
  $('brief-out').onclick = e => {
    const f = e.target.closest('[data-f]'); if (f) { const c = f.dataset.f; show.has(c) ? show.delete(c) : show.add(c); return render(); }
    if (e.target.closest('[data-act="clear"]')) { B = null; localStorage.removeItem(KEY); render(); drawMap(); return status('Briefing effacé.'); }
    const hd = e.target.closest('.hd'); if (hd) hd.parentElement.classList.toggle('open');
  };
  $('brief-out').onchange = e => { if (e.target.id === 'sw-zones') { showZones = e.target.checked; drawMap(); } };
  render();
  return { drawMap, render, load, importPc, get current() { return B; } };
})();
