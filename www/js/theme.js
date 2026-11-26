// Thème Material 3 : couleurs dynamiques Material You (Android 12+) ou palette de base ; clair / sombre / auto
const TONE = { 100: 0, 99: 10, 95: 50, 90: 100, 80: 200, 70: 300, 60: 400, 50: 500, 40: 600, 30: 700, 20: 800, 10: 900, 0: 1000 };
const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixHex = (a, b, t) => { const x = hexRgb(a), y = hexRgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
function m3scheme(p, dark) {   // palettes Android (accent1/2 = primaire/secondaire, neutral1/2) -> rôles Material 3
  const c = (pal, tone) => p[pal + '_' + TONE[tone]];
  if (!dark) return { primary: c('accent1', 40), 'on-primary': c('accent1', 100), 'primary-container': c('accent1', 90), 'on-primary-container': c('accent1', 10),
    'secondary-container': c('accent2', 90), 'on-secondary-container': c('accent2', 10),
    surface: c('neutral1', 99), 'on-surface': c('neutral1', 10), 'on-surface-variant': c('neutral2', 30), outline: c('neutral2', 50), 'outline-variant': c('neutral2', 80),
    'surface-low': c('neutral1', 95), 'surface-c': mixHex(c('neutral1', 95), c('neutral1', 90), .45), 'surface-hi': mixHex(c('neutral1', 95), c('neutral1', 90), .75), 'surface-highest': c('neutral1', 90) };
  const n10 = c('neutral1', 10), n20 = c('neutral1', 20);
  return { primary: c('accent1', 80), 'on-primary': c('accent1', 20), 'primary-container': c('accent1', 30), 'on-primary-container': c('accent1', 90),
    'secondary-container': c('accent2', 30), 'on-secondary-container': c('accent2', 90),
    surface: mixHex(n10, '#000000', .38), 'on-surface': c('neutral1', 90), 'on-surface-variant': c('neutral2', 80), outline: c('neutral2', 60), 'outline-variant': c('neutral2', 30),
    'surface-low': n10, 'surface-c': mixHex(n10, n20, .3), 'surface-hi': mixHex(n10, n20, .65), 'surface-highest': n20 };
}

const Theme = (() => {
  const K = 'vfr.theme', KD = 'vfr.dyn', Ins = plug('Insets'); let pal = null, applied = [];
  const pref = () => localStorage.getItem(K) || 'auto', dyn = () => localStorage.getItem(KD) !== '0';
  const isDark = () => pref() === 'dark' || (pref() === 'auto' && !!window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
  function renderSettings() {
    document.querySelectorAll('#seg-theme button').forEach(b => b.classList.toggle('on', b.dataset.v === pref()));
    $('sw-dyn').checked = !!pal && dyn(); $('sw-dyn').disabled = !pal;
    $('dyn-sub').textContent = pal ? 'Utilise les couleurs de ton fond d’écran' : 'Indisponible sur cet appareil (Android 12 minimum)';
  }
  function apply() {
    const d = isDark(), root = document.documentElement, st = root.style;
    root.dataset.theme = d ? 'dark' : 'light';
    applied.forEach(k => st.removeProperty(k)); applied = [];
    if (pal && dyn()) {
      let s = null; try { s = m3scheme(pal, d); } catch { }
      if (s && Object.values(s).every(v => /^#[0-9a-f]{6}$/i.test(v))) for (const [k, v] of Object.entries(s)) { st.setProperty('--md-' + k, v); applied.push('--md-' + k); }
    }
    try {
      const g = getComputedStyle(root), sf = g.getPropertyValue('--md-surface').trim(), nv = g.getPropertyValue('--md-surface-c').trim();
      const m = document.querySelector('meta[name=theme-color]'); if (m && sf) m.content = sf;
      if (Ins && sf) Ins.bars({ dark: d, status: sf, nav: nv }).catch(() => { });
    } catch { }
    try { window.dispatchEvent(new Event('themechange')); } catch { }
    renderSettings();
  }
  $('seg-theme').onclick = e => { const b = e.target.closest('button'); if (b) { localStorage.setItem(K, b.dataset.v); apply(); } };
  $('sw-dyn').onchange = e => { localStorage.setItem(KD, e.target.checked ? '1' : '0'); apply(); };
  $('in-gsmin').value = localStorage.getItem('vfr.gsmin') || 20;
  $('in-gsmin').onchange = e => localStorage.setItem('vfr.gsmin', Math.max(5, +e.target.value || 20));
  (async () => {
    try { if (Ins) { const r = await Ins.palette(); if (r && r.accent1_600) pal = r; } } catch { }
    apply();
    if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => pref() === 'auto' && apply());
  })();
  return { apply };
})();
