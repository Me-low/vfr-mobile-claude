// Mise à jour automatique OTA de l'interface (www/) depuis GitHub Pages
const Ota = (() => {
  const URL_KEY = 'vfr.ota.url';
  const DEFAULT_URL = 'https://me-low.github.io/vfr-mobile-claude/';
  let statusTxt = 'en attente';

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
    const I = plug('Insets');
    if (!I || !I.otaUpdate) {
      statusTxt = 'APK ancien (recompiler une fois pour activer l’OTA)';
      if (manual) snack(statusTxt, 4500);
      return;
    }
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
      statusTxt = 'URL GitHub Pages non configurée (voir Réglages)';
      if (manual) snack(statusTxt, 4000);
      return;
    }
    if (navigator.onLine === false) {
      statusTxt = 'hors ligne';
      if (manual) snack('Hors ligne : impossible de vérifier les mises à jour.');
      return;
    }

    try {
      statusTxt = 'vérification…';
      if (manual) snack('Vérification des mises à jour GitHub…');
      // 1. Lire le manifeste embarqué / actif en local
      let localManifest = { version: '', files: {} };
      try {
        const lr = await fetch('ota.json?_=' + Date.now());
        if (lr.ok) localManifest = await lr.json();
      } catch { }

      const info = await I.otaInfo();
      const curVer = info.version || localManifest.version || '';

      // 2. Lire le manifeste distant sur GitHub Pages
      const rr = await fetch(baseUrl + 'ota.json?_=' + Date.now(), { cache: 'no-store' });
      if (!rr.ok) throw new Error('HTTP ' + rr.status);
      const remote = await rr.json();

      if (!remote.version || remote.version === curVer) {
        statusTxt = `à jour (${curVer || 'local'})`;
        if (manual) snack(`Application déjà à jour (${curVer}).`);
        return;
      }

      // 3. Lister uniquement les fichiers dont le hash a changé
      const localFiles = localManifest.files || {};
      const fileList = Object.entries(remote.files || {}).map(([path, hash]) => ({
        path,
        changed: !info.active || localFiles[path] !== hash
      }));
      const nbChanged = fileList.filter(f => f.changed).length;

      statusTxt = `téléchargement ${remote.version} (${nbChanged} fichier(s))…`;
      snack(`Mise à jour ${remote.version} détectée (${nbChanged} fichier(s))…`, 6000);

      await I.otaUpdate({ baseUrl, version: remote.version, files: fileList });
      statusTxt = `prêt (${remote.version}) — rechargement…`;
      snack(`Mise à jour ${remote.version} installée !`, 2500);
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      statusTxt = 'erreur : ' + (e.message || e);
      if (manual) snack('Échec mise à jour : ' + (e.message || e), 5000);
    }
  }

  // Vérification automatique silencieuse 2,5 s après le démarrage
  setTimeout(() => check(false), 2500);

  return { check, getBaseUrl, setBaseUrl, status: () => statusTxt };
})();
