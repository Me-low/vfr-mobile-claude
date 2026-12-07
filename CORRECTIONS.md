# Corrections (6 décembre 2026)

## Fichiers modifiés
- www/css/app.css : l'onglet Briefing n'était pas masqué au démarrage (il recouvrait la carte) ni défilable
- www/index.html, www/js/geodesy.js, www/js/app.js : bouton « centrer sur la VAC » + recentrage automatique quand on change de carte VAC
- www/js/app.js : prévol sans carte OACI importée (plantage), codes OACI inconnus signalés
- www/js/sensors.js : boussole compensée de l'inclinaison (téléphone à plat ou debout)
- www/js/vacgeo.js : calage automatique tolérant (repli par régression + diagnostic détaillé) aux étiquettes mal lues (erreur « contradictoires avec le pas déduit ») + lecture des PDF compressés en ASCII85
- www/js/aero.js : nettoyage des VAC de l'ancien cycle AIRAC
- www/js/maps.js : noms de cartes échappés dans la liste
- www/js/ota.js : le manifeste est conservé dans le bundle OTA
- plugins/capacitor-insets/.../InsetsPlugin.java : un nouvel APK annule l'ancien bundle OTA
- plugins/capacitor-netsession/.../NetSessionPlugin.java : cookies SOFIA, en-tête set-cookie insensible à la casse
- .github/workflows/build-apk.yml : clé de signature debug stable, largeHeap, déploiement Pages non bloquant

## Fichiers supprimés (doublons inutiles)
- PdfMapPlugin.java, TileWarp.java (racine)
- plugins/capacitor-pdfmap/PdfMapPlugin.java et TileWarp.java (hors du dossier android/)
- plugins/vfr-pdfmap/ (ancienne version du plugin, non utilisée)
- tools/__pycache__/
