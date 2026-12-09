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

## Espaces aériens, alertes, coupe verticale, données SIA, météo avancée
- NOUVEAUX : www/js/airparse.js, www/js/airspace.js, www/js/wx.js
- www/index.html, www/css/app.css : cartes « Espaces aériens » et « Météo avancée » dans Réglages, boutons « Coupe verticale » et « Vents en altitude » dans Prévol, bandeau d'alerte sur la carte
- www/js/app.js : couches branchées sur la carte, alertes à chaque point GPS, bouton retour
- www/js/airac-db.js : les terrains, pistes et fréquences du SIA (si importés) priment sur OurAirports
- www/js/winds.js : niveaux de vent jusqu'à 500 hPa (environ FL180)
- plugins/capacitor-pdfmap/.../PdfMapPlugin.java : lecture de fichiers binaires (ZIP du SIA)

## VAC : seuil automatique selon la taille, commande locale par VAC
- www/js/app.js : seuil d'apparition calculé pour chaque VAC d'après sa taille réelle ; commande (pages, recentrer, masquer) posée sur chaque VAC ; repli en tuiles visible à tous les zooms
- www/js/maps.js : le rendu d'une VAC passe avant les tuiles de la carte OACI
- www/index.html, www/css/app.css : conteneur et style des commandes locales (l'ancienne pilule du haut est supprimée)

## Menu Cartes et VAC
- www/index.html, www/js/maps.js, www/css/app.css : menu Cartes refait (une fiche par aérodrome avec ses pages, curseur d'opacité, interrupteur « affichage automatique », boutons inutiles supprimés : « Calage .json », bouton flottant « Carte OACI »)
- www/js/app.js : plusieurs VAC affichées en même temps (une couche par VAC), apparition/disparition automatique selon le zoom et la vue

## Optimisations de vitesse
- www/js/maps.js : file d'attente des tuiles de carte (3 en parallèle, les plus récentes d'abord, tuiles sorties de l'écran abandonnées), décodage base64 plus rapide
- www/js/vacgeo.js, www/js/aero.js : analyse des graduations VAC dans un Web Worker (écran non figé), adresse SIA qui a marché mémorisée
- plugins/capacitor-pdfmap/.../PdfMapPlugin.java : tuiles servies par 3 fils parallèles (le cache disque n'attend plus un rendu), WebP VAC qualité 90

## Mise à jour automatique du dépôt (depuis le téléphone)
- .github/workflows/build-apk.yml : si un fichier `patch.zip` est déposé à la racine du dépôt, la compilation l'applique toute seule (le dépôt devient le contenu du zip, fichiers supprimés compris), le commit, puis compile l'APK. Ce fichier workflow doit être remplacé une fois à la main.

## Fichiers supprimés (doublons inutiles)
- PdfMapPlugin.java, TileWarp.java (racine)
- plugins/capacitor-pdfmap/PdfMapPlugin.java et TileWarp.java (hors du dossier android/)
- plugins/vfr-pdfmap/ (ancienne version du plugin, non utilisée)
- tools/__pycache__/
