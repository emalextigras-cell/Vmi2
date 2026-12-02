# Audit des tests — VMI2

Date de l'audit initial : 18 novembre 2026  
Mise à jour de l'état du dépôt : 2 décembre 2026  
Branche de référence : `main`  
Objectif : réduire les tests inutiles sans affaiblir les fonctions réellement utilisées avec la VMI Purevent Vision'R.

## Périmètre constaté lors de l'audit initial

- 44 fichiers `*.test.js` dans `tests/`.
- La commande `npm test` lance les tests Node.js avec `node --test`.
- La CI vérifie aussi la syntaxe JavaScript et les types JSDoc.
- Les tests ne sont pas importés par l'application dans le navigateur : leur nombre ne ralentit donc pas directement la VMI ni le téléchargement Bluetooth. Leur coût concerne principalement la maintenance et l'exécution de la CI.

## Tests à protéger

À conserver en priorité, car ils portent sur le matériel, le protocole ou la conservation des données :

- `bluetooth-protocol.test.js` : UUID, trames de commande et CRC capturés.
- `bluetooth-decoder.test.js` : décodage des trames et offsets historiques.
- `bluetooth-history-row.test.js` et `bluetooth-history-stream.test.js` : validation et reconstitution du flux d'historique, y compris les fragments manquants ou désordonnés.
- `bluetooth-session.test.js`, `bluetooth-write-queue.test.js` et `bluetooth-intentional-sync-disconnect.test.js` : séquencement, changement de session, déconnexion volontaire et synchronisation.
- `store.test.js`, `backup.test.js`, `legacy-migration.test.js` et `migration-retry-safety.test.js` : stockage, sauvegarde, compatibilité et migrations.
- `dataio.test.js` et `dataio-csv.test.js` : import des relevés.
- `psychrometry.test.js`, `hygrometric-analysis.test.js` et `hygrometric-diagnosis.test.js` : calculs et diagnostics hygrométriques.

Ces tests ne doivent pas être supprimés au seul motif qu'ils sont techniques.

## Candidats à simplification ou regroupement

### 1. Contrats et validations transversales

L'ancien fichier `analysis-contracts.test.js` a été réparti en suites plus ciblées dans la PR [#94](https://github.com/emalextigras-cell/Vmi2/pull/94). Sur le dépôt actuel, les contrats d'analyse sont répartis notamment dans :

- `analysis-temporal-contracts.test.js`
- `analysis-statistics-contracts.test.js`
- `analysis-hygrometric-contracts.test.js`
- `analysis-operating-comparison-contracts.test.js`
- `analysis-operating-reference-contracts.test.js`

La recommandation initiale de réduire les répétitions à l'intérieur de l'ancien fichier est donc dépassée. Le découpage améliore la localisation des contrats ; il ne justifie pas de supprimer les tests de dates extrêmes, de doublons ou de grands historiques, car ils protègent des fonctions publiques distinctes.

### 2. Comparaisons de vitesses

Les trois suites restent distinctes :

- `speed-analysis.test.js` vérifie les jours couverts et les jours communs par niveau manuel, ainsi que l'exclusion des codes bruts qui ne sont pas des niveaux manuels.
- `speed-comparison.test.js` vérifie les comparaisons hygrométriques sur les mêmes dates, la pondération par jour, les métriques d'humidité absolue et les conditions de comparabilité.
- `speed-time-context.test.js` vérifie la disponibilité des groupes par tranche horaire, les jours communs et les refus de comparaison lorsque la couverture est insuffisante.

Certains thèmes se recoupent (jours communs, niveaux manuels), mais les scénarios observés ne sont pas des doublons exacts. Aucun retrait n'est justifié à ce stade.

### 3. Dates et données extrêmes

Les dates hors plage JavaScript et les paramètres invalides sont testés dans plusieurs suites. Les fonctions concernées ont des contrats distincts ; conserver au moins un test par fonction publique qui doit filtrer ou rejeter ces entrées. Ne pas mutualiser artificiellement au prix de perdre la preuve que chaque fonction applique sa règle.

### 4. Analyse énergétique

Les suites énergétiques portent sur des fonctions et couches différentes (calcul estimatif, climat, disponibilité des données, rendu et persistance). Leur proximité de thème ne prouve pas qu'elles font double emploi. Vérifier les imports et les fonctions publiques testées avant toute suppression.

### 5. Tests structurels de l'interface

`repository-integrity.test.js` et `app-shell.test.js` protègent les ressources locales, les identifiants HTML, le cache du service worker, les imports et certains contrats d'interface. Ils sont utiles pour prévenir une page blanche ou une ressource absente. Éviter toutefois de les rendre dépendants de détails de mise en page sans valeur fonctionnelle.

## Décision de nettoyage initiale

Cette PR ne supprime aucun fichier de test. Elle retire toutefois un scénario autonome de `speed-time-context.test.js`, dont le cas est repris et renforcé dans `energy-readiness.test.js`. La première version de la PR avait aussi retiré des assertions de résultats dans deux tests de `analysis-contracts.test.js` ; cette perte de couverture a été identifiée pendant la revue et les assertions sont restaurées dans la correction.

La revue a identifié des candidats à simplification, mais les informations disponibles ne permettent pas de prouver qu'un scénario est impossible sur le matériel Purevent. Supprimer un test parce qu'il semble rare serait risqué, en particulier pour les erreurs d'horloge, les transferts interrompus et les fichiers incomplets.

## Mise à jour après le découpage — 2 décembre 2026

État vérifié sur `main`, commit `d2847cc62d6830a95536356da53db28f46e58c7d` :

- 76 fichiers `*.test.js` sont présents dans `tests/` après le découpage de PR #106.
- La CI de la PR #103 a exécuté 651 tests avec 0 échec ; syntaxe, ESLint et vérification JSDoc réussis. Les contrôles post-fusion `node-tests` et `build` de la PR #103 sont également réussis.
- Le nombre de fichiers de test a augmenté depuis l'audit initial, notamment parce que les contrats ont été répartis et que de nouvelles fonctions disposent de suites ciblées. Ce nombre seul ne mesure pas la redondance.
- La comparaison statique des trois suites de vitesses ne révèle pas de doublon exact justifiant une suppression.
- Aucun test Bluetooth, stockage, sauvegarde, import ou analyse hygrométrique n'est proposé à la suppression sur la base de cet audit.

### Revue des tests de qualité et de structure — 2 décembre 2026

- `data-quality.test.js` couvre les domaines physiques plausibles, la couverture et les anomalies de l'historique, les trames de remplacement et les pics transitoires.
- `measurement-filter.test.js` couvre le filtrage en flux : confirmation d'un changement, rejet de valeurs aberrantes, indépendance des capteurs et réinitialisation.
- `measurement-quality-integration.test.js` vérifie que les exclusions de qualité sont effectivement appliquées par plusieurs analyses métier (diagnostic hygrométrique, périodes, tendances, saisonnalité et consigne thermique).
- Ces trois suites se situent à des couches différentes (règles de qualité, filtre temps réel, intégration métier) ; leurs scénarios ne sont pas interchangeables.
- `repository-integrity.test.js` contrôle les ressources, ancres, identifiants, dépendances précachées, CSP/SRI et gestionnaires d'erreur vides.
- `app-shell.test.js` contrôle des invariants ciblés du shell, du cache et de l'interface ; `layer-boundaries.test.js` contrôle la séparation des responsabilités et l'absence de dépendances navigateur dans les modules purs ; `module-entrypoints.test.js` vérifie les exports et le comportement minimal du point d'entrée graphique.
- Les contrôles du cache et des ressources se recoupent partiellement, mais vérifient des garanties différentes. Aucun doublon exact justifiant une suppression n'a été démontré.

### Revue des tests énergétiques — 2 décembre 2026

- `energy-estimate.test.js` couvre l'interpolation sans extrapolation, l'intégration temporelle, les grands trous, les débits hors plage, l'estimation par mode manuel, les jours équilibrés et les conflits de doublons.
- `energy-climate.test.js` couvre le rapprochement journalier entre énergie estimée et mesures hygrométriques, les couvertures minimales, les valeurs entrantes absentes, les doublons contradictoires et les intervalles traversant minuit.
- `weekly-diagnostic.test.js` couvre la comparaison de deux fenêtres calendaires, les médianes journalières équilibrées, la couverture, l'exclusion des dates anciennes, l'ordre des relevés et les conflits. Il consomme le module énergie-climat ; il ne remplace pas ses tests unitaires.
- `energy-analysis-renderer.test.js` teste le rendu des états d'estimation, de rapprochement quotidien et de diagnostic hebdomadaire. `energy-readiness-renderer.test.js` teste un rendu DOM sûr de l'inventaire des champs bruts. Responsabilités distinctes.
- Aucun doublon exact n'est démontré entre ces suites énergétiques.

### Réorganisation réalisée — PR #106 — 2 décembre 2026

Après validation explicite, `energy-readiness.test.js` a été réparti en quatre suites ciblées :

- `csv-field-mapping.test.js` : 3 tests de mapping des champs CSV VMI+.
- `operating-analysis-contracts.test.js` : 8 tests des références et comparaisons des modes manuels.
- `temperature-limit.test.js` : 3 tests du seuil `Cons TMax`.
- `energy-readiness.test.js` : 2 tests de l'inventaire des champs énergétiques.

Les 16 intitulés de tests d'origine sont présents exactement une fois. Les blocs de tests et leurs assertions ont été repris tels quels ; seuls les imports ont été adaptés. CI PR #106 réussie : 651 tests, 0 échec, syntaxe, ESLint et JSDoc validés. Fusion squash : commit `d2847cc62d6830a95536356da53db28f46e58c7d`. Aucun code applicatif ni protocole Bluetooth n'a été modifié.

### Revue structurelle complémentaire — 2 décembre 2026

- `app-shell.test.js` (5 tests) protège le précache, la version du cache, le chargement SheetJS avec empreinte SRI, le blocage des commandes avancées et des invariants de navigation.
- `repository-integrity.test.js` (6 tests) vérifie les ressources et ancres, les dépendances atteignables depuis `app.js`, la CSP/SRI et l'absence de gestionnaires `catch` vides.
- `layer-boundaries.test.js` (3 tests) protège la séparation entre rendu et calcul métier, ainsi que l'indépendance des modules purs vis-à-vis du DOM et des API matérielles.
- `module-entrypoints.test.js` (2 tests) vérifie les exports publics de `charts.js` et le rendu d'un historique vide. Les tests de `chart-renderer.js` portent sur un autre module et d'autres contrats.
- Certains contrôles se recoupent partiellement autour du cache, des ressources et de SRI, mais les niveaux de garantie diffèrent. Aucun doublon exact ne justifie une suppression ou une fusion de fichiers.

### Revue des tests CSV et d'archivage source — 2 décembre 2026

- `dataio.test.js` (29 tests) couvre principalement les dates, le mapping VMI+, la conversion des lignes et l'historique. `dataio-csv.test.js` (12 tests) couvre le parsing CSV, les séparateurs, les guillemets, les fins de ligne et l'import natif à 124 colonnes. Les couches sont proches mais distinctes.
- `csv-import-clock-policy.test.js` (1 test) vérifie le parcours complet d'import et la politique sur les dates brutes anciennes ; les tests directs de `fixClock` dans `dataio.test.js` couvrent une fonction unitaire. Pas de doublon exact.
- Les 3 tests de `csv-field-mapping.test.js` couvrent des champs énergétiques bruts, les en-têtes répétés et la séparation explicite de Mode/Vitesse. Certains sujets recoupent les tests de mapping général, mais les jeux d'en-têtes et les champs vérifiés diffèrent.
- Deux tests de `dataio.test.js` portent sur le 29 février, mais l'un parse une date Excel numérique via SheetJS et l'autre une date texte française. Ils protègent deux chemins d'entrée distincts.
- `source-archive.test.js` (13 tests) couvre le stockage, l'intégrité SHA-256 et la restauration des originaux ; `source-import.test.js` (5 tests) couvre l'orchestration et l'ordre archivage-avant-parsing ; `source-archive-ui.test.js` (2 tests) couvre l'interface et le cache hors ligne. Ces couches sont complémentaires.
- Aucun test n'a été supprimé : les recoupements observés ne démontrent pas de doublon exact.

### Revue des tests Bluetooth — 2 décembre 2026

Les 16 suites Bluetooth recensées totalisent 134 tests :

- `bluetooth-protocol.test.js` (4) : UUID, caractéristiques, trames sortantes et CRC.
- `bluetooth-decoder.test.js` (13) : décodage entrant, longueurs, XOR et types de notifications.
- `bluetooth-capture-regression.test.js` (4) : rejeu de trames BLE réelles et parcours jusqu'au mapping VMI+.
- `bluetooth-runtime.test.js` (16) : orchestration des notifications, état live, sondes, historique et filtres.
- `bluetooth-session.test.js` (7), `bluetooth-response-gate.test.js` (8) et `bluetooth-write-queue.test.js` (8) : séquence de session, corrélation des réponses et sérialisation des écritures.
- `bluetooth-history-row.test.js` (5) et `bluetooth-history-stream.test.js` (23) : validation d'une ligne et reconstitution des fragments.
- `bluetooth-freshness.test.js` (7), `bluetooth-autoconnect.test.js` (4) et `bluetooth-intentional-sync-disconnect.test.js` (8) : fraîcheur, choix de l'appareil autorisé et cycle de synchronisation.
- `bluetooth-advanced-commands.test.js` (12) : confirmations et garde-fous des commandes avancées.
- `bluetooth-state-telemetry.test.js` (5), `bluetooth-status-source.test.js` (2) et `bluetooth-telemetry-chart.test.js` (8) : archivage des transitions, état Boost/Vacances et agrégations de télémétrie.

Les recoupements entre décodeur, runtime et rejeu de captures sont des tests à des niveaux différents. De même, la ligne historique, son flux de fragments et son intégration runtime ne sont pas interchangeables. Les suites de session, de réponse et de file d'écriture protègent des responsabilités séparées. La suite de commandes avancées reste un garde-fou de sécurité ; elle ne doit pas être retirée au motif qu'elle exerce aussi la file d'écriture.

Aucun doublon exact justifiant une suppression ou fusion n'a été démontré. Aucun test Bluetooth n'a été modifié ou supprimé pendant cette revue.

### Prochaine passe recommandée

Poursuivre l'audit par familles fonctionnelles, en recherchant des doublons exacts entre entrées, fonctions publiques et assertions. Ne supprimer ni fusionner aucun scénario sans équivalence démontrée et comparaison du nombre total de tests avant/après.

## Limites de cet audit

Cet inventaire est une revue statique des noms, imports et cas de test. Il ne constitue pas une preuve matérielle de ce que la VMI peut ou ne peut pas émettre. Les captures réelles du protocole et les fichiers réellement téléchargés restent la référence pour classer un scénario comme impossible.
