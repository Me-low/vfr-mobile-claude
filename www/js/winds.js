// Vents prévus en altitude (Open-Meteo : gratuit, sans clé) interpolés à l'altitude et à l'heure du vol, branche par branche
const Winds = (() => {
  const LV = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500], KEY = 'vfr.winds.v1';
  const VARS = ['wind_speed_10m', 'wind_direction_10m'].concat(...LV.map(l => [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`, `geopotential_height_${l}hPa`]));
  const mkUrl = pts => `https://api.open-meteo.com/v1/forecast?latitude=${pts.map(p => p[0].toFixed(3)).join(',')}&longitude=${pts.map(p => p[1].toFixed(3)).join(',')}&hourly=${VARS.join(',')}&wind_speed_unit=kn&timezone=GMT&forecast_days=3`;
  const toUV = (spd, dir) => [-spd * Math.sin(rad(dir)), -spd * Math.cos(rad(dir))];   // vent = d'où il vient
  function windAt(res, when, altFt) {
    const H = res && res.hourly; if (!H || !H.time || !H.time.length) return null;
    const t0 = Date.parse(H.time[0] + 'Z'); let i = Math.round((when - t0) / 3600e3); i = Math.max(0, Math.min(H.time.length - 1, i));
    const ground = res.elevation || 0, prof = [], at = (k) => H[k] && H[k][i];
    if (at('wind_speed_10m') != null && at('wind_direction_10m') != null) prof.push([ground + 10, ...toUV(at('wind_speed_10m'), at('wind_direction_10m'))]);
    for (const l of LV) { const g = at(`geopotential_height_${l}hPa`), s = at(`wind_speed_${l}hPa`), d = at(`wind_direction_${l}hPa`);
      if (g == null || s == null || d == null || g < ground + 30) continue;   // niveau sous le sol : ignoré
      prof.push([g, ...toUV(s, d)]); }
    if (!prof.length) return null; prof.sort((a, b) => a[0] - b[0]);
    const h = altFt * 0.3048; let u, v;
    if (h <= prof[0][0]) { u = prof[0][1]; v = prof[0][2]; }
    else if (h >= prof[prof.length - 1][0]) { u = prof[prof.length - 1][1]; v = prof[prof.length - 1][2]; }
    else for (let k = 1; k < prof.length; k++) if (h <= prof[k][0]) { const f = (h - prof[k - 1][0]) / (prof[k][0] - prof[k - 1][0]);
      u = prof[k - 1][1] + f * (prof[k][1] - prof[k - 1][1]); v = prof[k - 1][2] + f * (prof[k][2] - prof[k - 1][2]); break; }
    return { spd: Math.hypot(u, v), dir: (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360 };
  }
  async function legWinds(route, start, altFt, vp) {   // un vent par branche, pris au milieu de la branche à l'heure estimée de passage
    const mids = []; let cum = 0;
    for (let i = 0; i < route.length - 1; i++) { const a = route[i].ll, b = route[i + 1].ll, d = gcDistNm(a, b); mids.push({ p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], t: start.getTime() + (cum + d / 2) / vp * 3600e3 }); cum += d; }
    if (!mids.length || mids.length > 20) return null;
    const pts = mids.map(m => m.p), key = pts.map(p => p.map(x => x.toFixed(2)).join(',')).join(';'); let res = null, cache = null;
    try { cache = JSON.parse(localStorage.getItem(KEY)); } catch { }
    try {
      const j = JSON.parse(await (await fetch(mkUrl(pts))).text()); res = Array.isArray(j) ? j : [j];
      if (res.length !== pts.length || !res[0].hourly) throw new Error((j && j.reason) || 'réponse inattendue');
      try { localStorage.setItem(KEY, JSON.stringify({ key, t: Date.now(), res })); } catch { }
    } catch { res = cache && cache.key === key && Date.now() - cache.t < 12 * 3600e3 ? cache.res : null; }   // hors ligne : dernière prévision de la même route
    if (!res) return null;
    return mids.map((m, i) => { const w = windAt(res[i], m.t, altFt); return w ? { dir: w.dir, spd: w.spd, src: 'auto' } : null; });
  }
  async function point(lat, lon) {   // prévision brute pour un point (tableau des vents en altitude)
    const j = JSON.parse(await (await fetch(mkUrl([[lat, lon]]))).text()), r = Array.isArray(j) ? j[0] : j;
    if (!r || !r.hourly) throw new Error((j && j.reason) || 'réponse inattendue'); return r;
  }
  return { windAt, legWinds, point, LV };
})();
