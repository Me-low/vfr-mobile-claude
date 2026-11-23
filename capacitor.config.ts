import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'fr.vfr.briefing',
  appName: 'VFR Prévol',
  webDir: 'www',
  plugins: { CapacitorHttp: { enabled: true } }  // appels réseau natifs (pas de blocage CORS)
};

export default config;
