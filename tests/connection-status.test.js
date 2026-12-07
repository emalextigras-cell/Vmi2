import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyConnectionUiState,
  createConnectionStatusTracker
} from '../js/modules/connection-status.js';

test('classe les états Bluetooth détaillés sans confondre connexion, synchronisation et déconnexion', () => {
  assert.equal(classifyConnectionUiState('Connexion à Purevent…'), 'connecting');
  assert.equal(classifyConnectionUiState('Connecté à Purevent. Synchronisation des données…', true), 'syncing');
  assert.equal(classifyConnectionUiState('Connecté à Purevent.', true), 'connected');
  assert.equal(classifyConnectionUiState('Déconnexion demandée.', true), 'disconnecting');
  assert.equal(classifyConnectionUiState('Synchronisation terminée. Bluetooth déconnecté.'), 'disconnected');
  assert.equal(classifyConnectionUiState('Connexion impossible.'), 'error');
  assert.equal(classifyConnectionUiState('Connexion perdue. Appuie sur « Se connecter » pour reprendre.'), 'disconnected');
  assert.equal(classifyConnectionUiState('VMI silencieuse. Connexion fermée. Appuie sur « Se connecter » pour reprendre.'), 'disconnected');
  assert.equal(classifyConnectionUiState('Synchronisation incomplète. Connexion Bluetooth conservée.', true), 'error');
  assert.equal(classifyConnectionUiState('VMI silencieuse, reconnexion…'), 'connecting');
});

test('horodate uniquement les changements d’état et conserve le détail du message', () => {
  let now = 100;
  const tracker = createConnectionStatusTracker(() => now);
  const initial = tracker.current();
  assert.equal(initial.state, 'disconnected');
  assert.equal(initial.changedAt, null);

  now = 200;
  const connecting = tracker.update('Connexion à Purevent…');
  assert.equal(connecting.state, 'connecting');
  assert.equal(connecting.changedAt, 200);

  now = 300;
  const sameState = tracker.update('Recherche du service GATT…');
  assert.equal(sameState.state, 'connecting');
  assert.equal(sameState.changedAt, 200);
  assert.equal(sameState.detail, 'Recherche du service GATT…');

  now = 400;
  const syncing = tracker.update('Synchronisation de l’historique…', true);
  assert.equal(syncing.state, 'syncing');
  assert.equal(syncing.changedAt, 400);
});
