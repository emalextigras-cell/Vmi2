# Rejeu hors connexion des notifications Bluetooth

Le module `js/modules/bluetooth-replay.js` expose `replayBluetoothNotifications(frames)`. Il réutilise le décodeur Purevent de production, le contrôle d'ordre des fragments et le validateur des lignes d'historique.

## Format d'entrée

Le rejeu reçoit les **valeurs ATT des notifications**, dans leur ordre de réception. Il ne reçoit pas les paquets HCI ACL complets et ne parse pas directement un fichier `btsnoop_hci.log`.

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
- lignes valides, lignes rejetées et fragment final encore en attente.

Les lignes reconstituées sont retournées en mémoire dans `rows`. Le module ne les enregistre pas dans IndexedDB, ne modifie pas les sauvegardes et n'envoie aucune commande BLE.

## Limites importantes

- Le rejeu suit l'ordre fourni ; il ne simule pas les délais radio, GATT, les déconnexions ou les retransmissions du contrôleur.
- L'épuisement du tableau d'entrée **ne prouve pas** que le transfert VMI est terminé. `transferComplete` reste donc toujours `false`.
- Une capture démarrant au milieu d'un flux peut être signalée comme lacunaire au premier index observé ; il faut conserver le début du transfert pour certifier la continuité.
- Le parseur de conteneur HCI/btsnoop et l'extraction ATT depuis un fichier de capture restent une étape distincte à réaliser. Ne pas présenter cette première version comme un lecteur direct de `btsnoop_hci.log`.
- Les fixtures de tests sont synthétiques : aucune donnée de température, d'humidité ou d'historique privé issue des captures utilisateur n'est publiée dans le dépôt.

## Vérification

`npm test` exécute les tests de rejeu avec des trames synthétiques couvrant une ligne historique complète, un doublon, une lacune, un type inconnu et une entrée mal formée. Ces tests logiciels ne remplacent pas un rejeu du fichier HCI réel ni un essai sur VMI physique.
