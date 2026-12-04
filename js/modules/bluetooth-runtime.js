/**
 * Runtime Bluetooth de l'application.
 *
 * Les dépendances navigateur, l'état applicatif et le rendu sont injectés :
 * le comportement peut ainsi être testé sans charger app.js ni piloter une VMI.
 */

/**
 * Construit le traitement des notifications Bluetooth.
 * Les objets d'état sont récupérés à chaque notification car download est remplacé
 * lors du démarrage d'une nouvelle synchronisation.
 */
export function createBluetoothNotificationHandler(deps) {
  const {
    decodeVmiNotification,
    getDownload,
    getCur,
    getLastSeen,
    acceptHistoryFragment,
    markHistoryStreamInvalid,
    parseDownloadLine,
    incrementDlFrames,
    armTimer,
    finishDownload,
    updateLiveMetrics,
    log,
    hex,
    $,
    now = Date.now,
    onDecodedFrame = () => {},
    onStateTelemetry = () => {},
    onDiagnostic = () => {},
    filterMeasurement = (_key, value) => ({ value, status: 'accepted' }),
    resetMeasurementFilter = () => {}
  } = deps;

  // Une ligne peut être complète au niveau du flux (cinq fragments reçus)
  // sans encore avoir son séparateur de fin : celui-ci arrive au fragment 0
  // de la séquence suivante. La préserver avant toute remise à zéro du buffer.
  const flushCompletedHistoryBuffer = (download, complete) => {
    if (!complete || !download.buf) return false;
    const line = download.buf;
    download.buf = '';
    parseDownloadLine(line);
    return true;
  };

  return function handleNotification(ev) {
    const value = ev.target.value;
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const decoded = decodeVmiNotification(bytes);
    if (!decoded) {
      onDiagnostic('notification_missing_header', { length: bytes.length });
      return;
    }

    const timestamp = now();
    const download = getDownload();

    if (decoded.kind === 'invalid') {
      onDiagnostic('frame_invalid_' + decoded.reason, {
        type: decoded.type, length: decoded.length, reason: decoded.reason
      });
      const detail = decoded.reason === 'checksum'
        ? 'contrôle XOR invalide'
        : decoded.reason === 'length'
          ? 'longueur déclarée incohérente'
          : `notification tronquée : ${decoded.length}/${decoded.requiredLength} octets`;
      log(`Notification VMI invalide (type 0x${decoded.type.toString(16).padStart(2, '0')}) : ${detail}, ignorée.`);
      return;
    }

    if (decoded.kind === 'state' || decoded.kind === 'room' || decoded.kind === 'probes' || decoded.kind === 'ack') {
      onDecodedFrame(decoded.kind, decoded);
    }

    if (decoded.kind === 'history-count') {
      if (download.on) download.announcedTotalRows = decoded.count;
      log(`Nombre total de lignes d’historique annoncé par la VMI : ${decoded.count}.`);
      if (download.on) $('dlp').textContent = `Historique : ${decoded.count} lignes annoncées · réception des nouvelles lignes…`;
      return;
    }

    if (decoded.kind === 'history') {
      if (!download.on) return;
      if (!decoded.valid) {
        onDiagnostic('history_invalid_fragment', { length: decoded.length, reason: decoded.reason });
        const stream = download.historyStream;
        const previousLineComplete = stream.expectedFragments !== null &&
          stream.expectedChunk === stream.expectedFragments * 10;
        flushCompletedHistoryBuffer(download, previousLineComplete);
        markHistoryStreamInvalid(stream);
        download.integrityGap = true;
        download.buf = '';
        const detail = decoded.reason === 'checksum'
          ? 'contrôle XOR invalide'
          : decoded.reason === 'length'
            ? 'longueur déclarée incohérente'
            : 'trame tronquée';
        log(`Trame d’historique invalide (${detail}) : transfert marqué incomplet, synchronisation à relancer.`);
        return;
      }

      const payload = new TextDecoder('latin1').decode(decoded.payload);
      // Dans la capture Purevent, les lignes CSV datées utilisent cinq fragments (0 à 40).
      // Le premier fragment contient déjà la date complète ; les blocs de métadonnées non datés
      // ne sont pas soumis à cette règle.
      const previousSequence = download.historyStream.sequence;
      const previousLineComplete = download.historyStream.expectedFragments !== null &&
        download.historyStream.expectedChunk === download.historyStream.expectedFragments * 10;
      const integrity = acceptHistoryFragment(download.historyStream, {
        sequence: decoded.sequence,
        chunkIndex: decoded.chunkIndex,
        expectedFragments: /^\s*\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}:\d{2};/.test(payload) ? 5 : undefined,
        payload
      });
      if (integrity.duplicate) return;
      if (integrity.gap) {
        onDiagnostic('history_gap', { sequence: decoded.sequence, chunkIndex: decoded.chunkIndex });
        download.integrityGap = true;
        if (integrity.resetBuffer) {
          flushCompletedHistoryBuffer(download, previousLineComplete);
          download.buf = '';
        }
        log('Lacune ou désordre dans le flux historique : fragment incomplet écarté.');
      }
      if (!integrity.accepted) return;

      const frameCount = incrementDlFrames();
      if (frameCount % 200 === 1) log(`< trames d’historique reçues : ${frameCount}`);
      download.got = true;
      download.lastPacket = timestamp;
      download.lastAcceptedHistoryFragment = {
        at: timestamp,
        sequence: decoded.sequence,
        chunkIndex: decoded.chunkIndex
      };
      download.buf += payload;
      const lines = download.buf.split(/\r\n|\n|\r(?!$)/);
      download.buf = lines.pop();
      lines.forEach(parseDownloadLine);

      // Une ligne déjà connue marque la borne de coupure, mais on attend tous
      // les fragments observés de cette ligne avant de certifier la synchronisation.
      const lineComplete = download.historyStream.expectedFragments !== null &&
        download.historyStream.expectedChunk === download.historyStream.expectedFragments * 10;
      // Les lignes de la capture se terminent par un fragment sans séparateur ; le saut
      // de ligne arrive au début du fragment 0 de la séquence suivante. Dans ce cas,
      // parseDownloadLine vient de reconnaître la borne précédente : ne pas attendre
      // inutilement les cinq fragments de la ligne plus ancienne qui suit.
      const previousLineBoundary = previousSequence !== null &&
        decoded.sequence === previousSequence + 1 && previousLineComplete;
      if (download.on && download.reachedCut && (lineComplete || previousLineBoundary)) {
        // La dernière ligne utile est complète. Le buffer éventuel appartient déjà
        // à la ligne plus ancienne qui suit la borne et ne doit pas être importé.
        download.buf = '';
        finishDownload(true);
        return;
      }

      if (download.on) {
        $('dlp').textContent = `${download.rows.length} nouvelles lignes (index historique ${decoded.sequence + 1})`;
        armTimer();
        // L’octet 13 n’est pas interprété comme marqueur de fin : sa sémantique
        // n’est pas démontrée par la capture Purevent disponible.
      }
      return;
    }

    if (decoded.kind === 'unknown') {
      onDiagnostic('notification_unknown_type', { type: decoded.type, length: decoded.length });
    }
    log('< ' + hex(bytes));
    const cur = getCur();
    const lastSeen = getLastSeen();

    if (decoded.kind === 'state') {
      onStateTelemetry({ timestamp, decoded });
      cur.stateFrame = decoded.rawFrame;
      cur.filtre = decoded.filter;
      cur.jours = decoded.days;
      cur.vol = decoded.volume;
      cur.tmax = decoded.maxTemperature;
      cur.vit = decoded.rawSpeed + 1; // code brut VMI : ne jamais le traiter comme niveau manuel
      cur.boost = decoded.boost;
      cur.hol = decoded.holiday;
      cur.holidayDays = decoded.vacationDays;
      cur.surventilation = decoded.surventilation;
      cur.preheatSetpoint = decoded.preheatSetpoint;
      cur.preheatOn = decoded.preheatOn;
      cur.summerLimit = decoded.summerLimit;
      cur.fixedAirflow = decoded.fixedAirflow;
      cur.renewal = decoded.renewal;
      cur.airChangesPerHour = decoded.airChangesPerHour;
      cur.airflowM3h = decoded.airflowM3h;
      cur.rpm = null;
      lastSeen.state = timestamp;
      $('fi').textContent = cur.filtre;
      $('jf').textContent = cur.jours;
      $('vo').textContent = cur.vol;
      $('tm').textContent = cur.tmax;
      $('sp').textContent = cur.vit;
      $('bo').textContent = cur.boost ? 'Actif' : 'Arrêté';
      $('ho').textContent = cur.hol ? `Actif · ${cur.holidayDays} j restants` : 'Arrêté';
      $('sv').textContent = cur.surventilation ? 'Active' : 'Arrêtée';
      $('ph').textContent = cur.preheatOn ? 'En marche' : 'Arrêté';
      $('phSet').textContent = cur.preheatSetpoint > 0 ? cur.preheatSetpoint + ' °C' : 'Aucune';
      $('summerLimit').textContent = cur.summerLimit + ' °C';
      $('fixedFlow').textContent = cur.fixedAirflow ? 'Actif' : 'Inactif';
      $('renewal').textContent = Number.isFinite(cur.airChangesPerHour) ? cur.airChangesPerHour.toFixed(3) + ' vol/h' : '–';
      $('airflow').textContent = Number.isFinite(cur.airflowM3h) ? cur.airflowM3h + ' m³/h' : '–';
    } else if (decoded.kind === 'room') {
      cur.sal_t_raw = decoded.temperature;
      cur.sal_h_raw = decoded.humidity;
      cur.sal_t = filterMeasurement('sal_t', decoded.temperature).value;
      cur.sal_h = filterMeasurement('sal_h', decoded.humidity).value;
      lastSeen.salon = timestamp;
      $('tp').textContent = cur.sal_t;
      $('hp').textContent = cur.sal_h;
    } else if (decoded.kind === 'probes') {
      // Le protocole VMI+ utilise la localisation 0x08 pour un emplacement vide.
      // La capture Purevent confirme ce marqueur sur les trois derniers slots.
      cur.s1_t_raw = decoded.firstTemperature;
      cur.s1_h_raw = decoded.firstHumidity;
      cur.s2_t_raw = decoded.secondTemperature;
      cur.s2_h_raw = decoded.secondHumidity;
      if (decoded.firstLocation === 0x08) {
        resetMeasurementFilter('s1_t');
        resetMeasurementFilter('s1_h');
        cur.s1_t = null;
        cur.s1_h = null;
      } else {
        cur.s1_t = filterMeasurement('s1_t', decoded.firstTemperature).value;
        cur.s1_h = filterMeasurement('s1_h', decoded.firstHumidity).value;
      }
      if (decoded.secondLocation === 0x08) {
        resetMeasurementFilter('s2_t');
        resetMeasurementFilter('s2_h');
        cur.s2_t = null;
        cur.s2_h = null;
      } else {
        cur.s2_t = filterMeasurement('s2_t', decoded.secondTemperature).value;
        cur.s2_h = filterMeasurement('s2_h', decoded.secondHumidity).value;
      }
      lastSeen.probes = timestamp;
      $('ti').textContent = cur.s1_t ?? '–';
      $('hi').textContent = cur.s1_h ?? '–';
      $('t2').textContent = cur.s2_t ?? '–';
      $('h2').textContent = cur.s2_h ?? '–';
    } else {
      return;
    }

    updateLiveMetrics();
  };
}

/**
 * Construit la reconnexion automatique.
 * La gestion du timer reste injectable pour pouvoir tester les délais et annulations.
 */
export function createReconnectHandler(deps) {
  async function reconnect() {
    if (deps.isManualDisconnect() || !deps.getDevice() || deps.isConnectionRequestPending()) return;

    const intent = deps.getConnectionIntentGeneration();
    try {
      await deps.connectDevice(deps.getDevice(), intent);
    } catch (error) {
      if (intent !== deps.getConnectionIntentGeneration() || deps.isConnectionRequestPending()) return;
      deps.log('Reconnexion échouée : ' + error.message);
      deps.clearTimeout(deps.getReconnectTimer());
      deps.setReconnectTimer(deps.setTimeout(reconnect, 7000));
    }
  }
  return reconnect;
}
