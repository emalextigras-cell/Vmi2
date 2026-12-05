# Rejeu hors connexion des notifications Bluetooth

Le module `js/modules/bluetooth-replay.js` expose `replayBtsnoopHciCapture(buffer)` pour lire un conteneur btsnoop HCI UART/H4 (version 1, datalink 1002), ainsi que `replayBluetoothNotifications(frames)` pour rejouer directement des valeurs ATT. Il réutilise le décodeur Purevent de production, le contrôle d'ordre des fragments et le validateur des lignes d'historique.

## Lecture d'une capture btsnoop

Dans le navigateur, transmettre le contenu binaire du fichier à `replayBtsnoopHciCapture` :

```js
const buffer = await file.arrayBuffer();
const result = replayBtsnoopHciCapture(buffer);
console.log(result.replay);
```

L'extracteur parcourt les enregistrements btsnoop, sélectionne les paquets ACL contenant une notification ATT Handle Value Notification (`0x1B`) sur le canal ATT (`0x0004`), puis transmet leurs valeurs au rejeu. Il retourne aussi les index d'enregistrement, les horodatages Unix en microsecondes et les handles d'attribut.

Le parseur réassemble les fragments ACL de continuation associés au même handle de connexion avant d'extraire une notification ATT. Les continuations orphelines et les L2CAP incomplets en fin de capture sont comptabilisés séparément. Les écarts de longueur L2CAP restent exposés.

## Format d'entrée du rejeu ATT

`replayBluetoothNotifications(frames)` reçoit les **valeurs ATT des notifications**, dans leur ordre de réception.

Chaque entrée peut contenir :
- `bytes` : un `Uint8Array`, un `ArrayBuffer`, un tableau d'octets ou une chaîne hexadécimale ;
- ou directement la valeur brute dans l'un de ces formats.

Exemple de fixture (valeurs illustratives, non issues d'une installation réelle) :

```js
const result = replayBluetoothNotifications([
  { bytes: 'A5 B6 30 ...' },
  { bytes: new Uint8Array([0xA5, 0xB6, 0x30, ...]) }
]);
```

## Résultat

Le résumé distingue :
- trames sans en-tête, types inconnus et trames connues invalides ;
- notifications d'historique, fragments invalides, doublons et lacunes ;
- lignes valides, lignes rejetées et fragment final encore en attente ;
- séquence finale, fragment attendu et complétude de la dernière séquence.

Les lignes reconstituées sont retournées en mémoire dans `rows`. Lorsqu'un fragment manque après une séquence déjà complète, le rejeu préserve cette ligne complète avant de réinitialiser le buffer, comme le runtime Bluetooth. Le module ne les enregistre pas dans IndexedDB, ne modifie pas les sauvegardes et n'envoie aucune commande BLE.

## Limites importantes

- Le rejeu suit l'ordre fourni ; il ne simule pas les délais radio, GATT, les déconnexions ou les retransmissions du contrôleur.
- L'épuisement du tableau d'entrée **ne prouve pas** que le transfert VMI est terminé. `transferComplete` reste donc toujours `false`.
- Une capture démarrant au milieu d'un flux peut être signalée comme lacunaire au premier index observé ; il faut conserver le début du transfert pour certifier la continuité.
- Le parseur prend en charge le réassemblage ACL simple des L2CAP PDU à partir des fragments de continuation ordonnés d'un même handle. Il ne couvre pas tous les cas de captures Bluetooth possibles (multiples canaux concurrents complexes, perte/réordonnancement de paquets, ou autres transports HCI). Ne pas le présenter comme un analyseur universel.
- Les fixtures de tests sont synthétiques : aucune donnée de température, d'humidité ou d'historique privé issue des captures utilisateur n'est publiée dans le dépôt.

## Validation sur la capture HCI fournie — 5 décembre 2026

Le fichier utilisateur `btsnoop_hci.log` a été analysé localement. Pour éviter de publier des mesures d'historique ou des identifiants Bluetooth, la fixture `tests/fixtures/history-backfill-hci-trace.json` ne conserve que des métadonnées agrégées : ordre des séquences et fragments, masques de présence et d'intégrité XOR, longueurs utiles des fragments 30 et 40, positions des événements non-historiques et temps relatifs. Les temps de début de séquence et des événements sont quantifiés à 50 ms ; les temps individuels de chaque notification ne sont pas conservés. Les octets de payload sont remplacés à l'exécution par des lignes CSV synthétiques de même structure. L'empreinte SHA-256 relie la fixture à la capture source sans publier celle-ci.

La trace du canal capteurs (handle ATT `0x000E`) contient :
- 1 890 notifications ATT ;
- 1 880 trames d'historique `0x30`, dont 10 avec XOR invalide ;
- 4 notifications sans en-tête `A5 B6` ;
- 400 séquences observées, de 0 à 399 ;
- 356 séquences de données complètes et 19 incomplètes parmi les séquences 25 à 399 ;
- la séquence 399 s'arrête au fragment 0.

Le test `tests/history-backfill-hci-replay.test.js` reconstruit un flux synthétique à partir de ces métadonnées et le fait passer dans le décodeur et le moteur de rejeu existants. Il vérifie les compteurs, les lignes complètes, les anomalies et l'état final incomplet. Les tests de l'extracteur HCI/L2CAP restent couverts séparément par `tests/bluetooth-replay.test.js`.

**Portée de la preuve :** ce test valide le traitement applicatif des anomalies et la structure de la trace ; il ne constitue pas un rejeu octet pour octet de la capture d'origine. Il ne prouve ni la réception des 824 lignes annoncées ni la fin effective du transfert. Aucune commande BLE n'est envoyée.

## Vérification

`npm test` exécute les tests de rejeu avec des conteneurs btsnoop et des trames synthétiques couvrant l'extraction ATT, une ligne historique complète, un doublon, une lacune, un type inconnu, un XOR invalide, une capture tronquée et une entrée mal formée. Ces tests logiciels ne remplacent pas encore la validation du fichier HCI utilisateur ni un essai sur VMI physique.
