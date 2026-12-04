# Rejeu hors connexion des notifications Bluetooth

Le module `js/modules/bluetooth-replay.js` expose `replayBtsnoopHciCapture(buffer)` pour lire un conteneur btsnoop HCI UART/H4 (version 1, datalink 1002), ainsi que `replayBluetoothNotifications(frames)` pour rejouer directement des valeurs ATT. Il réutilise le décodeur Purevent de production, le contrôle d'ordre des fragments et le validateur des lignes d'historique.

## Lecture d'une capture btsnoop

Dans le navigateur, transmettre le contenu binaire du fichier à `replayBtsnoopHciCapture` :

```js
const buffer = await file.arrayBuffer();
const result = replayBtsnoopHciCapture(buffer);
console.log(result.replay);
```

L'extracteur parcourt les enregistrements btsnoop, sélectionne les paquets ACL contenant une notification ATT Handle Value Notification (`0x1B`) sur le canal ATT (`0x0004)), puis transmet leurs valeurs au rejeu. Il retourne aussi les index d'enregistrement, les horodatages Unix en microsecondes et les handles d'attribut.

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

## Vérification

`npm test` exécute les tests de rejeu avec des conteneurs btsnoop et des trames synthétiques couvrant l'extraction ATT, une ligne historique complète, un doublon, une lacune, un type inconnu, un XOR invalide, une capture tronquée et une entrée mal formée. Ces tests logiciels ne remplacent pas encore la validation du fichier HCI utilisateur ni un essai sur VMI physique.
