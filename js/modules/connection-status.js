const LABELS = Object.freeze({
  disconnected: 'Déconnecté',
  connecting: 'Connexion…',
  connected: 'Connecté',
  syncing: 'Synchronisation…',
  disconnecting: 'Déconnexion…',
  error: 'Erreur'
});

function normalizeStatus(message) {
  return String(message || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Adapte les messages du service Bluetooth à un état d'interface stable.
 * Les messages détaillés restent affichés séparément ; aucune logique GATT n'est modifiée.
 * @param {string} message
 * @param {boolean} [isConnected]
 * @returns {'disconnected'|'connecting'|'connected'|'syncing'|'disconnecting'|'error'}
 */
export function classifyConnectionUiState(message, isConnected = false) {
  const text = normalizeStatus(message);
  if (text.includes('deconnecte') || text.includes('bluetooth deconnecte') ||
      text.includes('connexion perdue')) return 'disconnected';
  if (text.includes('impossible') || text.includes('echec') || text.includes('erreur') ||
      text.includes('interrompue') || text.includes('incomplete') || text.includes('delai depasse')) return 'error';
  if (text.includes('deconnexion demandee') || text.includes('deconnexion en cours')) return 'disconnecting';
  if (text.includes('reconnexion') || text.includes('connexion a ') ||
      text.includes('recherche du service') || text.includes('service gatt')) {
    return 'connecting';
  }
  if (text.includes('synchronisation') && !text.includes('terminee')) return 'syncing';
  return isConnected ? 'connected' : 'disconnected';
}

/**
 * Suit uniquement les transitions d'état pour horodater le dernier changement.
 * @param {()=>number} [now]
 */
export function createConnectionStatusTracker(now = () => Date.now()) {
  let state = 'disconnected';
  let changedAt = null;
  return {
    /** @param {string} message @param {boolean} [isConnected] */
    update(message, isConnected = false) {
      const next = classifyConnectionUiState(message, isConnected);
      if (next !== state) {
        state = next;
        changedAt = now();
      }
      return { state, label: LABELS[state], changedAt, detail: String(message || '') };
    },
    current() {
      return { state, label: LABELS[state], changedAt };
    }
  };
}
