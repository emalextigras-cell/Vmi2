const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createHash } = require('node:crypto');

const cliPath = process.env.PLAYWRIGHT_CLI;
assert.ok(cliPath, 'PLAYWRIGHT_CLI doit pointer vers le binaire Playwright installé par npm exec.');

const playwrightPackage = path.dirname(fs.realpathSync(cliPath));
const { chromium } = require(path.join(playwrightPackage, 'index.js'));

const root = path.resolve(__dirname, '..');
const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function createStaticServer() {
  return http.createServer((request, response) => {
    const pathname = new URL(request.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/favicon.ico') {
      response.writeHead(204).end();
      return;
    }

    let relativePath;
    try {
      relativePath = decodeURIComponent(pathname).replace(/^\/+/, '');
    } catch {
      response.writeHead(400).end('Bad request');
      return;
    }

    const requestedPath = path.resolve(root, relativePath || 'index.html');
    if (requestedPath !== root && !requestedPath.startsWith(root + path.sep)) {
      response.writeHead(403).end('Forbidden');
      return;
    }

    let filePath = requestedPath;
    try {
      if (fs.statSync(filePath).isDirectory()) filePath = path.join(filePath, 'index.html');
      const body = fs.readFileSync(filePath);
      response.writeHead(200, {
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
        'Content-Type': contentTypes[path.extname(filePath)] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff'
      });
      response.end(body);
    } catch {
      response.writeHead(404).end('Not found');
    }
  });
}

async function main() {
  const server = createStaticServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/`;
  let browser;

  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ acceptDownloads: true });
    const browserErrors = [];

    page.on('pageerror', error => browserErrors.push(`pageerror: ${error.message}`));
    page.on('console', message => {
      if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`);
    });

    const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    assert.equal(response.status(), 200, 'La page d’accueil doit répondre HTTP 200.');

    await page.locator('main h1').waitFor({ state: 'visible' });
    assert.equal(await page.locator('main h1').textContent(), 'VMI Purevent');
    assert.equal(await page.locator('.test-banner').textContent(), 'APPLICATION DE TEST — VMI-TEST');

    const expectedSections = ['accueil', 'diagnostic', 'analyses', 'historique', 'reglages', 'donnees'];
    for (const id of expectedSections) {
      assert.equal(await page.locator(`#${id}`).count(), 1, `La section #${id} doit exister une seule fois.`);
    }
    assert.equal(await page.locator('#dataAvailabilityStatus[role="status"][aria-live="polite"]').count(), 1);
    assert.equal(await page.locator('#dataQualityOverview[role="status"][aria-live="polite"]').count(), 1);

    await page.getByRole('link', { name: 'Données', exact: true }).click();
    await page.locator('#dataAvailabilityStatus').waitFor({ state: 'visible' });
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 900 });
      const dimensions = await page.locator('#donnees').evaluate(element => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth
      }));
      assert.ok(
        dimensions.scrollWidth <= dimensions.clientWidth,
        `L’écran Données ne doit pas déborder horizontalement à ${width}px : ${JSON.stringify(dimensions)}`
      );
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.getByRole('link', { name: 'Historique', exact: true }).click();
    await page.locator('#historyStatus[role="status"][aria-live="polite"]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-days="30"]').getAttribute('aria-pressed'), 'true');
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 900 });
      const dimensions = await page.locator('#historique').evaluate(element => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth
      }));
      assert.ok(
        dimensions.scrollWidth <= dimensions.clientWidth,
        `L’écran Historique ne doit pas déborder horizontalement à ${width}px : ${JSON.stringify(dimensions)}`
      );
    }
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.getByRole('link', { name: 'Diagnostic', exact: true }).click();
    await page.locator('#diagnostic').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).hash, '#diagnostic');

    await page.getByRole('link', { name: 'Analyses', exact: true }).click();
    await page.locator('#analyses').waitFor({ state: 'visible' });
    assert.equal(new URL(page.url()).hash, '#analyses');
    for (const sectionId of ['#analysis-hygrometry', '#analysis-temporal', '#analysis-speeds']) {
      const section = page.locator(sectionId);
      if (!(await section.getAttribute('open'))) await section.locator(':scope > summary').click();
    }
    await page.locator('#analysis-energy > summary').click();
    await page.locator('#analysis-quality > summary').click();
    await page.locator('#historyBackfillPanel > summary').click();
    const explanationChecks = [
      ['#diagnostic', 'Méthode et limites', 'Les constats reposent sur l’historique sélectionné'],
      ['#reglages', 'Méthode et limites', 'La synchronisation historique démarre automatiquement'],
      ['#historyBackfillPanel', 'Méthode et limites', 'La VMI transmet son flux historique'],
      ['#analyses', 'Méthode et limites', 'La période du diagnostic suit la sélection ci-dessus'],
      ['#analysis-hygrometry', 'Méthode et limites', 'ΔHA = humidité absolue intérieure'],
      ['#analysis-temporal', 'Méthode et limites', 'Les médianes quotidiennes et saisonnières reposent'],
      ['#analysis-speeds', 'Méthode et limites', 'Les résultats décrivent les périodes observées'],
      ['#analysis-energy', 'Méthode et limites', 'Le calcul utilise le débit exporté en m³/h'],
      ['#historique', 'Méthode et limites', 'Utilise les cases « Séries affichées »'],
      ['#historique', 'Méthode et limites', 'Les états identiques successifs sont dédupliqués'],
      ['#donnees', 'Méthode et limites', 'Cela signifie seulement que sa provenance n’est pas reliée'],
      ['#donnees', 'Méthode et limites', 'Le fichier source est archivé séparément des relevés normalisés'],
      ['#analyses', 'Conservation et provenance des données', 'Les graphiques, les fichiers sources archivés'],
      ['#historique', 'Chronologie et relevés détaillés', 'La chronologie est la vue principale']
    ];
    for (const [sectionSelector, summaryText, bodyText] of explanationChecks) {
      const disclosure = page.locator(sectionSelector).locator('details.explanation-details').filter({ hasText: bodyText });
      assert.equal(await disclosure.count(), 1, `L’explication « ${summaryText} » est présente.`);
      assert.equal((await disclosure.locator(':scope > summary').textContent()).trim(), summaryText);
      assert.equal(await disclosure.getAttribute('open'), null, `L’explication « ${summaryText} » est repliée par défaut.`);
      const paragraph = disclosure.locator('p').filter({ hasText: bodyText });
      assert.equal(await paragraph.count(), 1, `Le contenu « ${summaryText} » est conservé.`);
      assert.equal(await paragraph.isVisible(), false, `Le détail « ${summaryText} » est masqué par défaut.`);
      await disclosure.locator(':scope > summary').click();
      assert.equal(await paragraph.isVisible(), true, `Le détail « ${summaryText} » devient lisible à la demande.`);
      await disclosure.locator(':scope > summary').click();
      assert.equal(await paragraph.isVisible(), false, `Le détail « ${summaryText} » peut être refermé.`);
    }
    for (const [sectionSelector, , bodyText] of explanationChecks) {
      const summary = page.locator(sectionSelector).locator('details.explanation-details').filter({ hasText: bodyText }).locator(':scope > summary');
      const bounds = await summary.boundingBox();
      assert.ok(bounds && bounds.height >= 44, 'La zone tactile des explications mesure au moins 44 px.');
    }
    const deltaValue = page.locator('#deltaHA');
    const deltaHint = deltaValue.locator('xpath=following-sibling::small[1]');
    assert.equal((await deltaHint.textContent()).trim(), 'ΔHA positif : air entrant plus sec');
    assert.equal(await deltaHint.evaluate(node => getComputedStyle(node).display), 'block');
    assert.equal(await deltaValue.evaluate(node => node.nextElementSibling?.tagName), 'SMALL',
      'Le rappel ΔHA suit immédiatement la valeur dans le DOM.');
    assert.equal(await deltaHint.evaluate(node => getComputedStyle(node).display), 'block',
      'Le rappel ΔHA est empilé sous la valeur par le CSS.');
    assert.equal(await page.locator('#hygroPeriods').locator('xpath=ancestor::details[contains(@class,"explanation-details")]').count(), 0,
      'Les durées restent visibles hors du bloc méthodologique replié.');
    await page.locator('#dataQuality details.explanation-details').waitFor({ state: 'attached' });
    assert.equal((await page.locator('#dataQuality details.explanation-details > summary').textContent()).trim(), 'Détail des contrôles');
    assert.equal(await page.locator('#dataQuality > p.note').count(), 2, 'Couverture et alertes qualité restent visibles.');
    assert.equal(await page.locator('#dataQuality details.explanation-details').getAttribute('open'), null,
      'Le détail qualité ligne par ligne est replié par défaut.');
    assert.equal(await page.locator('#analysis-energy > summary').textContent().then(value => value.includes('Énergie estimée')), true,
      'Le caractère estimé reste visible dans le titre énergie.');
    const dashboardMethod = page.locator('.dashboard-method-details');
    assert.equal(await dashboardMethod.count(), 1);
    assert.equal(await dashboardMethod.getAttribute('open'), null, 'La méthode ΔHA de l’Accueil est repliée par défaut.');
    const dashboardMethodBounds = await dashboardMethod.locator(':scope > summary').boundingBox();
    assert.ok(dashboardMethodBounds && dashboardMethodBounds.height >= 44, 'La zone tactile de la méthode ΔHA mesure au moins 44 px.');
    assert.equal(await page.locator('[data-info-tooltip]').count(), 0, 'Aucun paragraphe long n’est réduit à une bulle isolée.');
    assert.equal(await page.locator('details.info-tooltip').count(), 0, 'Les anciennes bulles de paragraphes ne sont plus utilisées.');
    const manualSafetyNote = page.locator('#diagnostic > p.note').filter({ hasText: 'Toute modification de réglage reste manuelle.' });
    assert.equal(await manualSafetyNote.count(), 1);
    assert.equal(await manualSafetyNote.isVisible(), true, 'La règle de commande manuelle reste immédiatement visible.');
    assert.equal(await page.locator('#backfillOutcomeNote').isVisible(), true, 'Les conséquences du rattrapage restent visibles près du bouton.');
    assert.equal(await page.locator('#operatingProfileSpeedCodeNote').isVisible(), true, 'Le code vitesse brut reste distingué des modes manuels.');
    assert.equal(await page.locator('#diagnosticSharingNote').count(), 1, 'La précaution de partage du diagnostic est présente.');
    assert.equal(await page.locator('#dashboardLiveMeasurementStatus').evaluate(node => node.tagName), 'P');
    assert.equal(await page.locator('#liveCaptureStatus[role="status"][aria-live="polite"]').count(), 1);
    assert.equal(await page.locator('#unverifiedAdvancedCommands p.note').count(), 1);

    // Intégration : opt-in IndexedDB, vérification SHA-256 et isolation des échecs.
    const archiveFixtureFileName = 'vmi2-diagnostic-optin-fixture.csv';
    const archiveFixtureContent = 'Date;Température;Humidité\n11/12/2026 10:00;20;50\n';
    const seededArchive = await page.evaluate(async ({ fileName, content }) => {
      const [{ createStore }, { saveSourceArchive }] = await Promise.all([
        import('/js/modules/store.js'),
        import('/js/modules/source-archive.js')
      ]);
      const store = createStore({ databaseName: 'VMI_PUREVENT_DB_TEST', storeName: 'data' });
      const file = new File([content], fileName, { type: 'text/csv', lastModified: Date.now() });
      const saved = await saveSourceArchive(file, store, { importedAt: new Date().toISOString() });
      return { id: saved.id, sha256: saved.metadata.sha256, size: saved.metadata.size };
    }, { fileName: archiveFixtureFileName, content: archiveFixtureContent });
    await page.locator('#refreshSourceArchives').evaluate(button => button.click());
    await page.waitForFunction(() => document.querySelector('#sourceArchiveSummary')?.textContent?.includes('1 fichier(s) source original(aux) archivé(s)'));

    await page.locator('#diagnostic .diagnosis-export > summary').click();
    const jsonDownloadPromise = page.waitForEvent('download');
    await page.locator('#exportAiDiagnostic').click();
    const jsonDownload = await jsonDownloadPromise;
    assert.ok(jsonDownload.suggestedFilename().endsWith('.json'), 'L’export doit produire un fichier JSON unique.');
    const diagnosticJson = JSON.parse(fs.readFileSync(await jsonDownload.path(), 'utf8'));
    assert.equal(diagnosticJson.schema, 'vmi2-ai-diagnostic');
    assert.equal(diagnosticJson.schemaVersion, 1);
    assert.match(diagnosticJson.markdownSummary, /Diagnostic complet VMI2/);
    assert.ok(diagnosticJson.markdownSummary.includes('ΔHA = HA intérieure − HA air entrant'));
    assert.ok(Array.isArray(diagnosticJson.datasets.history));
    assert.equal(diagnosticJson.inventory.history.count, diagnosticJson.datasets.history.length);
    assert.deepEqual(diagnosticJson.datasets.sourceArchiveContents, []);
    assert.equal(diagnosticJson.inventory.sourceArchives.count, 1);
    assert.equal(diagnosticJson.inventory.sourceArchives.includedOriginalContents, 0);
    await page.waitForFunction(() => document.querySelector('#aiDiagnosticExportStatus')?.textContent?.includes('Export terminé'));
    assert.match(await page.locator('#aiDiagnosticExportStatus').textContent(), /Export terminé/);

    await page.locator('#includeAiDiagnosticSources').check();
    const optedInFullDownloadPromise = page.waitForEvent('download');
    await page.locator('#exportAiDiagnostic').click();
    const optedInFullDownload = await optedInFullDownloadPromise;
    const optedInFullJson = JSON.parse(fs.readFileSync(await optedInFullDownload.path(), 'utf8'));
    assert.equal(optedInFullJson.datasets.sourceArchiveContents.length, 1, 'Le dossier complet doit inclure l’archive après opt-in.');
    assert.equal(optedInFullJson.datasets.sourceArchiveContents[0].fileName, archiveFixtureFileName);
    assert.equal(optedInFullJson.datasets.sourceArchiveContents[0].contentBase64, Buffer.from(archiveFixtureContent, 'utf8').toString('base64'));
    assert.equal(optedInFullJson.datasets.sourceArchiveContents[0].sha256, createHash('sha256').update(archiveFixtureContent, 'utf8').digest('hex'));
    assert.equal(optedInFullJson.inventory.sourceArchives.includedOriginalContents, 1);
    await page.waitForFunction(() => document.querySelector('#aiDiagnosticExportStatus')?.textContent?.includes('Archives originales incluses : 1'));

    await page.locator('#aiDiagnosticType').selectOption('reliability');
    assert.equal(await page.locator('#includeAiDiagnosticSources').isEnabled(), true);
    assert.equal(await page.locator('#includeAiDiagnosticSources').isChecked(), true);
    const optedInReliabilityDownloadPromise = page.waitForEvent('download');
    await page.locator('#exportAiDiagnostic').click();
    const optedInReliabilityDownload = await optedInReliabilityDownloadPromise;
    const optedInReliabilityJson = JSON.parse(fs.readFileSync(await optedInReliabilityDownload.path(), 'utf8'));
    assert.equal(optedInReliabilityJson.diagnosticType, 'reliability');
    assert.equal(optedInReliabilityJson.datasets.sourceArchiveContents.length, 1, 'Le diagnostic de fiabilité doit aussi autoriser l’opt-in.');
    assert.equal(optedInReliabilityJson.datasets.sourceArchiveContents[0].sha256, seededArchive.sha256);

    await page.locator('#aiDiagnosticType').selectOption('full');
    await page.evaluate(() => {
      window.__originalArchiveIndexGet = IDBObjectStore.prototype.get;
      const originalGet = window.__originalArchiveIndexGet;
      IDBObjectStore.prototype.get = function (key) {
        if (key === 'sourceArchive:index') {
          throw new DOMException('Échec simulé de lecture de l’index', 'UnknownError');
        }
        return originalGet.call(this, key);
      };
    });
    const indexFailureDownloadPromise = page.waitForEvent('download');
    await page.locator('#exportAiDiagnostic').click();
    const indexFailureDownload = await indexFailureDownloadPromise;
    const indexFailureJson = JSON.parse(fs.readFileSync(await indexFailureDownload.path(), 'utf8'));
    await page.evaluate(() => {
      IDBObjectStore.prototype.get = window.__originalArchiveIndexGet;
      delete window.__originalArchiveIndexGet;
    });
    assert.ok(indexFailureJson.sourceArchiveFailures.some(item => item.fileName === 'Index des archives'));
    assert.equal(indexFailureJson.inventory.sourceArchives.includedOriginalContents, 0);
    assert.equal(await page.locator('#aiDiagnosticExportStatus').getAttribute('data-state'), 'warning');

    await page.getByRole('link', { name: 'Historique', exact: true }).click();
    const chronologyPanel = page.locator('#historyChronologyPanel');
    if (!(await chronologyPanel.getAttribute('open'))) await chronologyPanel.locator(':scope > summary').click();
    await page.locator('#historySourceFilter').selectOption('imports');
    await page.waitForFunction(fileName => document.querySelector('#historyChronology')?.textContent?.includes(fileName), archiveFixtureFileName);
    assert.ok(
      (await page.locator('#historyChronology').textContent()).includes(archiveFixtureFileName),
      'Un échec de lecture pendant l’export ne doit pas faire disparaître les archives de la chronologie.'
    );

    await page.evaluate(async ({ id }) => {
      const { createStore } = await import('/js/modules/store.js');
      const store = createStore({ databaseName: 'VMI_PUREVENT_DB_TEST', storeName: 'data' });
      const key = 'sourceArchive:' + id;
      const record = await store.get(key);
      window.__originalSourceArchiveRecord = record;
      const damagedBytes = new Uint8Array(record.size);
      damagedBytes.fill(0);
      await store.set(key, { ...record, blob: new Blob([damagedBytes], { type: record.mimeType }) });
    }, { id: seededArchive.id });
    await page.getByRole('link', { name: 'Diagnostic', exact: true }).click();
    await page.locator('#aiDiagnosticType').selectOption('full');
    const damagedArchiveDownloadPromise = page.waitForEvent('download');
    await page.locator('#exportAiDiagnostic').click();
    const damagedArchiveDownload = await damagedArchiveDownloadPromise;
    const damagedArchiveJson = JSON.parse(fs.readFileSync(await damagedArchiveDownload.path(), 'utf8'));
    assert.equal(damagedArchiveJson.datasets.sourceArchiveContents.length, 0, 'Une archive dont le SHA-256 ne correspond plus ne doit pas être exportée.');
    assert.ok(damagedArchiveJson.sourceArchiveFailures.some(item => item.fileName === archiveFixtureFileName && /SHA-256/.test(item.error)));
    assert.equal(await page.locator('#aiDiagnosticExportStatus').getAttribute('data-state'), 'warning');
    await page.evaluate(async ({ id }) => {
      const { createStore } = await import('/js/modules/store.js');
      const store = createStore({ databaseName: 'VMI_PUREVENT_DB_TEST', storeName: 'data' });
      await store.set('sourceArchive:' + id, window.__originalSourceArchiveRecord);
      delete window.__originalSourceArchiveRecord;
    }, { id: seededArchive.id });

    const specializedExports = [
      { type: 'technical', title: /Diagnostic technique de l’application VMI2/, verify: json => {
        assert.ok(json.diagnostic.technicalState);
        assert.ok(json.diagnostic.ble);
        assert.equal(json.diagnostic.gatt.services.length, 2);
        assert.equal(json.diagnostic.gatt.crc.finalXor, 0x13);
        assert.ok(json.diagnostic.gatt.notificationEvents);
        assert.ok(json.diagnostic.registerObservations.register24);
        assert.ok(json.diagnostic.registerObservations.register25);
        assert.ok(json.diagnostic.registerObservations.register26);
        assert.equal(json.datasets, undefined);
        assert.equal(json.connection.status, undefined);
      } },
      { type: 'reliability', title: /Diagnostic de fiabilité des données VMI2/, verify: json => {
        assert.ok(json.dataQuality);
        assert.ok(json.synchronization);
        assert.ok(Array.isArray(json.datasets.history));
        assert.ok(Array.isArray(json.datasets.sourceArchives));
        assert.equal(json.diagnostic, undefined);
      } },
      { type: 'scientific', title: /Diagnostic scientifique et analytique VMI2/, verify: json => {
        assert.ok(json.scientific.analysisContext);
        assert.ok(json.scientific.assistantSummary);
        assert.ok(json.formulaMetadata.psychrometry);
        assert.ok(Array.isArray(json.datasets.history));
        assert.ok(Array.isArray(json.datasets.liveSamples));
        assert.ok(Array.isArray(json.datasets.stateTelemetry));
        assert.equal(json.diagnostic.ble, undefined);
      } }
    ];
    for (const item of specializedExports) {
      await page.locator('#aiDiagnosticType').selectOption(item.type);
      const specializedDownloadPromise = page.waitForEvent('download');
      await page.locator('#exportAiDiagnostic').click();
      const specializedDownload = await specializedDownloadPromise;
      assert.ok(specializedDownload.suggestedFilename().endsWith('.json'));
      const specializedJson = JSON.parse(fs.readFileSync(await specializedDownload.path(), 'utf8'));
      assert.equal(specializedJson.diagnosticType, item.type);
      assert.equal(specializedJson.inventory.sourceArchives.includedOriginalContents, 0);
      if (item.type === 'technical' || item.type === 'scientific') {
        assert.equal(await page.locator('#includeAiDiagnosticSources').isDisabled(), true);
        assert.equal(await page.locator('#includeAiDiagnosticSources').isChecked(), false);
      }
      assert.match(specializedJson.markdownSummary, item.title);
      item.verify(specializedJson);
      await page.waitForFunction(() => document.querySelector('#aiDiagnosticExportStatus')?.textContent?.includes('Export terminé'));
    }

    await page.waitForTimeout(1000);
    assert.deepEqual(browserErrors, [], 'Aucune erreur JavaScript ou console ne doit survenir au démarrage et pendant la navigation.');

    console.log('Smoke test navigateur réussi : démarrage, sections principales et navigation Diagnostic/Analyses.');
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
