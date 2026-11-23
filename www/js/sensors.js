// Boussole (magnétique) et baromètre natif (plugin Baro)
const Sensors = {
  startCompass(cb) {
    const ang = () => (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    window.addEventListener('deviceorientationabsolute', e => {
      if (e.alpha == null) return;
      cb((360 - e.alpha + ang() + 360) % 360);   // cap magnétique du haut de l'écran
    }, true);
  },
  async startBaro(cb) {
    const B = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Baro;
    if (!B) return false;
    try { await B.addListener('pressure', e => cb(e.hpa)); await B.start(); return true; } catch { return false; }
  }
};
