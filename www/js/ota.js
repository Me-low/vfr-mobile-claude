// Mise à jour automatique OTA de l'interface (www/) depuis GitHub Pages
const Ota = (() => {
  const URL_KEY = 'vfr.ota.url';
  const DEFAULT_URL = 'https://me-low.github.io/vfr-mobile-claude/';
  let statusTxt = 'en attente';

  function getPlugin() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Insets) {
      return window.Capacitor.Plugins.Insets;
    }
    if (typeof plug === 'function') return plug('Insets');
    return null;
  }

  function notify(msg, ms = 3500) {
    if (typeof snack === 'function') {
      snack(msg, ms);
      return;
    }
    const el = document.getElementById('snack');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(el._t);
    el._t = setTimeout(() => { el.hidden = true; }, ms);
  }

  function updateUi(ver) {
    const stEl = document.getElementById('ota-status');
    if (stEl) stEl.textContent = statusTxt;
    const verEl = document.getElementById('ota-ver');
    if (verEl && ver) verEl.textContent = ver;
  }

  function getBaseUrl() {
    let u = (localStorage.getItem(URL_KEY) || DEFAULT_URL).trim();
    if (u && !u.endsWith('/')) u += '/';
    return u;
  }

  function setBaseUrl(u) {
    u = (u || '').trim();
    if (u && !u.endsWith('/')) u += '/';
    localStorage.setItem(URL_KEY, u);
  }

  async function check(manual = false) {
    try {
      const I = getPlugin();
      if (!I || !I.otaUpdate) {
        statusTxt = 'plugin natif absent (réinstaller le dernier APK)';
        updateUi();
        if (manual) notify(statusTxt, 4500);
        return;
      }

      const baseUrl = getBaseUrl();
      if (!baseUrl) {
        statusTxt = 'URL GitHub Pages non configurée';
        updateUi();
        if (manual) notify(statusTxt, 4000);
        return;
      }

      if (navigator.onLine === false) {
        statusTxt = 'hors ligne';
        updateUi();
        if (manual) notify('Hors ligne : impossible de vérifier les mises à jour.');
        return;
      }

      statusTxt = 'vérification…';
      updateUi();
      if (manual) notify('Vérification des mises à jour GitHub…');

      let localManifest = { version: '', files: {} };
      try {
        const lr = await fetch('ota.json?_=' + Date.now());
        if (lr.ok) localManifest = await lr.json();
      } catch { }

      const info = await I.otaInfo();
      const curVer = info.version || localManifest.version || '';
      updateUi(curVer || 'embarquée');

      const rr = await fetch(baseUrl + 'ota.json?_=' + Date.now(), { cache: 'no-store' });
      if (!rr.ok) throw new Error('HTTP ' + rr.status);
      const remote = await rr.json();

      if (!remote.version || remote.version === curVer) {
        statusTxt = `à jour (${curVer || 'local'})`;
        updateUi(curVer || 'local');
        if (manual) notify(`Application déjà à jour (${curVer}).`);
        return;
      }

      const localFiles = localManifest.files || {};
      const fileList = Object.entries(remote.files || {}).map(([path, hash]) => ({
        path,
        changed: !info.active || localFiles[path] !== hash
      }));
      fileList.push({ path: 'ota.json', changed: true });   // garde le manifeste dans le bundle : les prochaines mises à jour ne retéléchargent que le nécessaire
      const nbChanged = fileList.filter(f => f.changed).length;

      statusTxt = `téléchargement ${remote.version} (${nbChanged} fichier(s))…`;
      updateUi();
      notify(`Mise à jour ${remote.version} détectée (${nbChanged} fichier(s))…`, 6000);

      await I.otaUpdate({ baseUrl, version: remote.version, files: fileList });
      statusTxt = `prêt (${remote.version}) — rechargement…`;
      updateUi(remote.version);
      notify(`Mise à jour ${remote.version} installée !`, 2500);
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      statusTxt = 'erreur : ' + (e && e.message ? e.message : e);
      updateUi();
      if (manual) notify('Échec mise à jour : ' + (e && e.message ? e.message : e), 5000);
    }
  }

  function init() {
    const btn = document.getElementById('btn-ota-check');
    if (btn && !btn._otaBound) {
      btn._otaBound = true;
      btn.addEventListener('click', () => check(true));
    }
    const I = getPlugin();
    if (I && I.otaInfo) {
      I.otaInfo().then(info => {
        if (info && info.version) updateUi(info.version);
      }).catch(() => {});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  setTimeout(() => check(false), 2500);

  return { check, getBaseUrl, setBaseUrl, status: () => statusTxt };
})();
