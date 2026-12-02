# Audit de l’export CSV VMI+ — schéma observé le 10 novembre 2026

## Périmètre et méthode

Fichier source analysé : `00_A0_50_48_B4_A3-2026-11-10-16_55.csv`, fourni dans la conversation.

- 3 premières lignes : métadonnées et libellés de groupes.
- 4e ligne : 124 en-têtes de colonnes.
- 800 lignes de données, chacune de 124 cellules.
- 794 horodatages distincts.
- 462 lignes portent une date brute de 2026 et 338 une date brute de 2018.
- Les valeurs d’exemple ci-dessous sont les chaînes présentes dans le fichier, virgules décimales comprises. « Distincts » compte les valeurs non vides distinctes, sans interpréter leur unité.

Cet inventaire décrit un seul export réel. Une colonne constante ou vide dans ce fichier peut être utilisée dans un autre export ou une autre configuration.

## Correspondance avec l’import actuel

Le parseur `js/modules/dataio.js` normalise les champs suivants : Date, Event, Vol(m3), mode, Cons Res, Cons HydroR, Cons TMax, durée de fonctionnement, saison, état système, panne, compteurs moteur/réseau, pression moteur, état/indice filtre, vitesse brute, débit, Cons Dp, tachymètre, PWM, Offset Press, deux colonnes % fonct, Dcint, Tempext, les mesures des blocs P0/P1 et les données salon du bloc Asst.

Les champs ci-dessus sont stockés sous des noms explicites dans l’objet historique (par exemple `eventRaw`, `vmiSpeedRaw`, `rpm`, `vmiAbsP0`). Les valeurs « Hum abs » des colonnes 42 et 45 restent brutes : leur unité et leur correspondance physique ne sont pas déclarées comme confirmées.

Le parseur ne transforme pas toutes les colonnes en propriétés de l’historique. En particulier, Tcu, TRMN (Deg), Caisson, Version Soft, les valeurs des colonnes 31–38 et les blocs capteurs génériques ne sont pas intégralement représentés dans les relevés normalisés.

## Inventaire des colonnes

Les indices sont zéro-based, comme dans les tableaux JavaScript. Les plages de colonnes sont inclusives.

| Index | En-tête(s) | Valeurs observées sur 800 lignes | Couverture / diversité | Traitement actuel |
|---:|---|---|---:|---|
| 0 | Date | dates 2018 et 2026 | 800 / 794 dates distinctes | `t` et `rk` |
| 1 | Event | 35, 0, 1, 33, 2… | 800 / 9 | `eventRaw` |
| 2 | Vol(m3) | 337 | 800 / 1 | `volumeRaw` |
| 3 | mode | 1, 2 | 800 / 2 | `vmiModeRaw` (mode brut VMI+, pas vitesse manuelle) |
| 4–5 | Cons Res, Cons HydroR | 4/12 ; 0 | 800 chacune | `consResRaw`, `consHydroRRaw` |
| 6 | Tcu | 28 | 800 / 1 | non normalisé |
| 7 | Cons TMax | 25 | 800 / 1 | `consTmaxRaw` |
| 8 | TRMN (Deg) | valeurs décimales, ex. 09,3 ; 09,5 | 800 / 22 | non normalisé |
| 9–10 | Caisson, Version Soft | 1 ; 6.4.2 | 800 chacune / 1 | non normalisé |
| 11–14 | Duree fonc (j), Saison, Etat Systeme, Panne | compteurs/jours, codes 0–4 | 800 chacune | `d`, `seasonRaw`, `systemStateRaw`, `failureRaw` |
| 15–18 | Kmoteur, Jmoteur, Kreseau, Jreseau | 4225, 47, 1268, 99 | 800 chacune / 1 | champs `*Raw` correspondants |
| 19 | Pression Moteur | ex. 11,2 ; 11,0 ; 11,1 | 800 / 89 | `motorPressureRaw` |
| 20–21 | Etat filtre, Indice Encr (%) | 172 à 145 environ ; 90 | 800 chacune | `fil`, `filterIndexPct` |
| 22–26 | Vitesse, Debit, Cons Dp, Tachy (rpm), PWM (1/1000) | codes/vitesses et mesures numériques | 800 chacune | champs bruts `vmiSpeedRaw`, `debit`, `consDpRaw`, `rpm`, `vmiPwmRaw` |
| 27–30 | Offset Press, % fonct, % fonct, Dcint | 10,2 ; valeurs 0–16 ; 0 | 800 chacune | champs bruts correspondants |
| 31–33 | en-tête NA | FU | 800 chacune / 1 | non normalisé ; en-têtes génériques |
| 34–38 | Position Volet Reel, TConsBypass, Position Volet Voulue, Etat Algo, Type Bypass | 0 ; 0 ; 0 ; TEXT ; INACTIF | 800 chacune / 1 | non normalisé |
| 39 | Tempext | température extérieure, ex. 17,6 | 800 / 196 | `tExt` |
| 40–42 | P0_SortieResitance : Temp, Hum rel (%), Hum abs (%) | ex. 17,7 ; 73 ; 09,05 | 800 chacune | `t1`, `h1`, `vmiAbsP0` |
| 43–45 | P1_EntreeAir : Temp, Hum rel (%), Hum abs (%) | ex. 17,6 ; 74 ; 09,12 | 800 chacune | `te`, `he`, `vmiAbsP1` |
| 46–48 | P2 : Temp (Deg), Hum rel, Hum abs | OFF | 800 chacune / 1 | non normalisé |
| 49–60 | P3, P4, P5, P7 et cellules NA | cellules vides dans cet export | 0 non vides | non normalisé |
| 61–114 | Capt1 à Capt9, six colonnes par bloc : Type/Zone, Id, Data1, Data2, Data3, att | Type/Zone = OFF pour chaque bloc ; autres cellules vides | 800 OFF par bloc ; autres = 0 | non normalisé |
| 115–120 | Asst : Type/Zone, Id, Data1, Data2, Data3, att | ASSIS/01 ; 042EF33A ; Data1 et Data2 | 800 chacune | `st` = température intérieure (°C), `sh` = humidité relative intérieure (%) ; correspondance confirmée par l’utilisateur le 02/12/2026 |
| 121–123 | NA | cellules vides | 0 non vides | non normalisé |

### Groupes de colonnes indiqués dans la troisième ligne

- 2 : reglage ; 11 : Etat ; 20 : Filtre ; 22 : Ventilateur.
- 28 : Resistance ; 29 : HydroR ; 34 : By-Pass.
- 40 : P0_SortieResitance ; 43 : P1_EntreeAir ; 46 : P2_SortieHydroR ; 49 : P3_SolarR ; 52 : P4_SortieBP ; 55 : P5_AirExtBP ; 58 : P7_PressionFiltre.
- 61, 67, 73, 79, 85, 91, 97, 103, 109 : Capt1, Capt2, Capt3, Capt4, Capt5, Cap6, Capt7, Capt8, Capt9.
- 115 : Asst.

Les libellés génériques répétés (Temp, Hum rel, Type/Zone, Data1…) ne suffisent pas seuls à établir la signification des cellules. Exception confirmée par l’utilisateur le 02/12/2026 : le bloc `Asst` d’identifiant `042EF33A` est la sonde d’ambiance intérieure, avec `Data1` = température en °C et `Data2` = humidité relative en %. `Data3`` reste non interprété. Aucun sens physique, unité ou rôle de commande n’est déduit pour les autres champs non documentés.

## Conservation des données : architecture constatée

### Couche brute — fichier source original

L’import passe par `archiveAndImportSource()` avant le parsing. Le module `source-archive.js` conserve le Blob original dans IndexedDB, identifie le fichier par SHA-256 et permet de vérifier son intégrité. L’interface expose « Télécharger l’original » dans la bibliothèque des fichiers sources archivés.

C’est la couche de référence pour conserver exactement les 124 colonnes, les en-têtes, les métadonnées, les cellules vides, OFF, NA, les séparateurs et le format du fichier. Il n’est donc pas nécessaire de recopier 124 cellules dans chaque relevé normalisé pour ne pas perdre l’original.

### Couche normalisée — historique

`recFrom()` extrait les champs explicitement mappés pour les analyses. L’export analytique `historyToCsv()` produit actuellement 25 colonnes : mesures normalisées, quelques champs VMI+ bruts et provenance de la date. Il ne constitue pas un export intégral des 124 colonnes.

### Sauvegarde et restauration

- Sauvegarde JSON v1 : historique, données live et métadonnées ; pas de fichiers source originaux.
- Sauvegarde JSON v2 : ajoute les archives sources originales si la case « Inclure les fichiers sources originaux » est cochée ; depuis la PR [#128](https://github.com/emalextigras-cell/Vmi2/pull/128), cette case est cochée par défaut (elle peut être décochée pour alléger le fichier).
- Sauvegarde JSON v3 : ajoute les captures Bluetooth ; les archives sources sont facultatives et dépendent de la même case, cochée par défaut.
- La sauvegarde fournie du 20/11/2026 est en version 1 : 848 relevés historiques, sans tableau `sourceArchives`. Elle ne contient donc pas le CSV original.

**Conséquence pratique :** l’inclusion des fichiers sources est désormais activée par défaut dans les nouvelles sauvegardes JSON v2/v3 ; décocher la case uniquement pour produire une sauvegarde plus légère. Le téléchargement direct de l’original reste disponible dans la bibliothèque des archives sources. La sauvegarde v1 du 20/11/2026 ne permet pas de reconstituer le fichier CSV original.

## Règles à préserver pour les évolutions futures

1. Ne pas inventer d’unité ni de sémantique pour les champs non confirmés.
2. Ne pas confondre `mode` VMI+ et vitesse manuelle Bluetooth.
3. Ne pas assimiler les valeurs Hum abs brutes à une humidité absolue normalisée sans validation indépendante.
4. Conserver l’original byte-for-byte dans l’archive source et continuer à vérifier son SHA-256.
5. Conserver les règles de date déjà en place : les dates brutes 2018 d’un import CSV ne sont pas automatiquement recalées ; seules les reconstructions Bluetooth validées et marquées restent éligibles.
6. Si un futur export « complet » est ajouté, le distinguer explicitement de l’export analytique et inclure les données brutes sans écraser ni renommer les en-têtes d’origine.

## Sources et limites

- Export fourni : `00_A0_50_48_B4_A3-2026-11-10-16_55.csv` (analyse des 804 lignes physiques).
- Code vérifié sur `main` au commit `e3a16e76ac29f5df5749931a2dde610d0527406f` : `js/modules/dataio.js`, `js/modules/source-import.js`, `js/modules/source-archive.js`, `js/modules/history-csv.js`, `js/modules/backup.js`, `js/app.js`, `js/types/vmi-types.d.ts`.
- Sauvegarde fournie : `vmi-sauvegarde-2026-11-20.json` (version 1, 848 relevés, aucune archive source incluse).
- Les statistiques décrivent uniquement cet export. Les champs non interprétés restent à confirmer à partir d’autres exports ou d’une documentation constructeur.


## Correctifs validés après l’audit (2 décembre 2026)

- Le mapping CSV exploite désormais la ligne des groupes (ligne précédant les en-têtes) pour repérer `P0_SortieResitance`, `P1_EntreeAir` et `Asst`, au lieu de dépendre uniquement des indices fixes. Les indices historiques restent un repli si les groupes sont absents.
- La sonde `Asst` `042EF33A` est confirmée comme sonde intérieure : `Data1` → `st` (°C), `Data2` → `sh` (% HR). `Data3` reste brut/non interprété.
- Chaque relevé importé reçoit une provenance vers l’archive SHA-256, le nom du fichier et le numéro de ligne physique du fichier source.
- Le compte rendu d’import distingue les lignes parsées des relevés conservés après le contrôle temporel, et affiche les groupes d’horodatages répétés ainsi que ceux dont les valeurs sont contradictoires. Le fichier source original reste archivé.
- Aucun changement au protocole Bluetooth, aux UUID, aux registres, au CRC ou aux commandes de pilotage.
