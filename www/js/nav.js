// Guidage vers le point suivant : distance, relèvement, route à suivre, écart latéral (XTK), ETE/ETA, passage automatique au point suivant, « Direct vers »
const Nav = (() => {
  let wps = null, idx = -1, org = null, tgt = null;
  const hm = min => { if (!isFinite(min) || min < 0) return '--'; const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`; };
  const draw = () => { if (typeof map !== 'undefined' && map && map.getSource && map.getSource('navline')) geo('navline', EMPTY); };
  function render(html) { const r = $('navrow'); r.hidden = !html; if (html) $('navtxt').innerHTML = html; }
  function setRoute(r) { if (!r || r.length < 2) return stop(); wps = r.map(x => ({ id: x.id, ll: x.ll })); idx = 1; org = wps[0].ll; tgt = wps[1]; render('Cap sur ' + esc(tgt.id) + '…'); }
  function direct(id, ll, from) { wps = null; idx = -1; org = from; tgt = { id, ll }; render('Direct vers ' + esc(id) + '…'); }
  function stop() { wps = null; idx = -1; org = tgt = null; render(''); draw(); }
  function skip(silent) { if (!tgt) return; if (wps && idx + 1 < wps.length) { org = tgt.ll; idx++; tgt = wps[idx]; } else { if (silent !== true) snack('Dernier point atteint : guidage terminé.'); stop(); } }
  const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function update(lat, lon, gs, trk) {
    if (!tgt) return null; const p = [lat, lon];
    let dist = gcDistNm(p, tgt.ll), brg = trueCourse(p, tgt.ll); const dtk = trueCourse(org, tgt.ll);
    if (dist < 0.8 || (dist < 3 && Math.abs(dAng(brg, dtk)) > 100)) {   // arrivé ou point dépassé
      const last = !(wps && idx + 1 < wps.length), id = tgt.id; snack(last ? `Arrivée : ${id}` : `${id} atteint : cap sur ${wps[idx + 1].id}`); skip(true); if (!tgt) return null;
      dist = gcDistNm(p, tgt.ll); brg = trueCourse(p, tgt.ll);
    }
    const d13 = gcDistNm(org, p) / 3440.065, xtk = Math.asin(Math.sin(d13) * Math.sin(rad(trueCourse(org, p) - trueCourse(org, tgt.ll)))) * 3440.065;   // >0 : à droite de la route
    const ete = gs >= 20 ? dist / gs * 60 : NaN, eta = isFinite(ete) ? new Date(Date.now() + ete * 6e4) : null, z = n => String(n).padStart(2, '0');
    render(`<span>VERS <b>${esc(tgt.id)}</b></span><span>${dist.toFixed(1)} NM</span><span>BRG <b>${pad3(brg - mv())}°</b></span><span>DTK ${pad3(dtk - mv())}°</span>` +
      `<span>ETE ${hm(ete)}${eta ? ' · ' + z(eta.getUTCHours()) + z(eta.getUTCMinutes()) + 'Z' : ''}</span><span>XTK ${Math.abs(xtk).toFixed(1)} NM ${Math.abs(xtk) < 0.05 ? '' : (xtk > 0 ? 'D' : 'G')}</span>`);
    if (typeof map !== 'undefined' && map && map.getSource && map.getSource('navline')) geo('navline', line([[lon, lat], [tgt.ll[1], tgt.ll[0]]]));
    return { dist, brg, dtk, xtk, ete, id: tgt.id };
  }
  $('nav-skip').onclick = () => skip(); $('nav-stop').onclick = () => stop();
  return { setRoute, direct, stop, skip, update, get active() { return !!tgt; }, get target() { return tgt && tgt.id; } };
})();
