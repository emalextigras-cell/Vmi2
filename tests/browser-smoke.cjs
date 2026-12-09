const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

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
    const page = await browser.newPage();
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
    for (const sectionId of ['#analysis-temporal', '#analysis-speeds']) {
      const section = page.locator(sectionId);
      if (!(await section.getAttribute('open'))) await section.locator(':scope > summary').click();
    }
    for (const note of [
      page.locator('#analysis-temporal > p.note').filter({ hasText: 'Les médianes quotidiennes et saisonnières' }),
      page.locator('#analysis-temporal > p.note').filter({ hasText: 'Le moteur de conseil existant distingue' }),
      page.locator('#analysis-speeds > p.note').filter({ hasText: 'Les modes manuels 1, 2 et 3' })
    ]) {
      assert.equal(await note.count(), 1, 'Une explication méthodologique est présente dans les Analyses.');
      assert.equal(await note.isVisible(), true, 'Une explication méthodologique reste visible sans info-bulle.');
      assert.equal(await note.locator('xpath=ancestor::details[contains(@class, "info-tooltip")]').count(), 0);
    }

    await page.waitForFunction(() => document.querySelectorAll('[data-info-tooltip]').length === 0, null, { timeout: 5000 });
    const infoTooltips = page.locator('details.info-tooltip');
    const tooltipCount = await infoTooltips.count();
    const remainingMarkers = await page.locator('[data-info-tooltip]').count();
    assert.ok(tooltipCount >= 6, `Les textes explicatifs balisés doivent être convertis en info-bulles (trouvées : ${tooltipCount}, marqueurs restants : ${remainingMarkers}).`);
    const manualSafetyNote = page.locator('#diagnostic > p.note').filter({ hasText: 'Toute modification de réglage reste manuelle.' });
    await page.locator('#historyBackfillPanel > summary').click();
    const backfillLimitNote = page.locator('#historyBackfillPanel > p.note').filter({ hasText: 'Cette tentative ne certifie jamais que toute la fenêtre a été couverte.' });
    const importPreviewNote = page.locator('#dataImport > p.note').filter({ hasText: 'l’aperçu détaillé des colonnes et des ambiguïtés avant import reste à développer.' });
    for (const note of [manualSafetyNote, backfillLimitNote, importPreviewNote]) {
      assert.equal(await note.count(), 1, 'Chaque avertissement important reste présent une seule fois.');
      assert.equal(await note.isVisible(), true, 'Chaque avertissement important reste visible sans ouvrir une info-bulle.');
      assert.equal(await note.locator('xpath=ancestor::details[contains(@class, "info-tooltip")]').count(), 0);
    }
    const firstTooltip = infoTooltips.first();
    assert.equal(await firstTooltip.getAttribute('open'), null, 'Une info-bulle est fermée par défaut.');
    assert.equal(await firstTooltip.locator('.info-tooltip-content').isVisible(), false);
    await firstTooltip.locator('summary').click();
    await firstTooltip.locator('.info-tooltip-content').waitFor({ state: 'visible' });
    assert.ok(await firstTooltip.getAttribute('open') !== null, 'Un toucher ouvre l’explication.');
    await page.locator('main h1').click();
    assert.equal(await firstTooltip.getAttribute('open'), null, 'Un toucher hors de la bulle la referme.');
    await firstTooltip.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.ok(await firstTooltip.getAttribute('open') !== null, 'Le clavier permet d’ouvrir l’explication.');
    await page.keyboard.press('Escape');
    assert.equal(await firstTooltip.getAttribute('open'), null, 'Échap referme la bulle.');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Afficher l’explication');
    await page.setViewportSize({ width: 320, height: 900 });
    await firstTooltip.locator('summary').click();
    const tooltipBounds = await firstTooltip.locator('.info-tooltip-content').boundingBox();
    assert.ok(tooltipBounds && tooltipBounds.x >= 0 && tooltipBounds.x + tooltipBounds.width <= 320,
      'La bulle doit rester entièrement visible sur un écran de 320 px.');
    await page.locator('main h1').click();
    const rubricIds = ['#accueil', '#historique', '#reglages', '#donnees'];
    let previousRubricTooltip = null;
    for (const rubricId of rubricIds) {
      if (rubricId === '#reglages' && !(await page.locator('#historyBackfillPanel').getAttribute('open'))) {
        await page.locator('#historyBackfillPanel > summary').click();
      }
      if (rubricId === '#reglages') {
        await page.locator('#technicalDiagnostic > summary').click();
        await page.locator('#technicalDiagnostic details.assistant-details').last().locator(':scope > summary').click();
      }
      const rubricTooltip = page.locator(rubricId).locator('details.info-tooltip:visible').first();
      assert.equal(await rubricTooltip.count(), 1, `Une aide contextuelle visible existe dans la rubrique ${rubricId}.`);
      await rubricTooltip.locator('summary').click();
      await rubricTooltip.locator('.info-tooltip-content').waitFor({ state: 'visible' });
      assert.ok(await rubricTooltip.getAttribute('open') !== null, `L’aide de ${rubricId} s’ouvre.`);
      if (previousRubricTooltip) {
        assert.equal(await previousRubricTooltip.getAttribute('open'), null, 'Une seule info-bulle reste ouverte à la fois.');
      }
      const rubricBounds = await rubricTooltip.locator('.info-tooltip-content').boundingBox();
      assert.ok(rubricBounds && rubricBounds.x >= 0 && rubricBounds.x + rubricBounds.width <= 320,
        `L’info-bulle de ${rubricId} reste dans l’écran de 320 px.`);
      previousRubricTooltip = rubricTooltip;
    }
    await page.locator('main h1').click();
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(await page.locator('#dashboardLiveMeasurementStatus').evaluate(node => node.tagName), 'P');
    assert.equal(await page.locator('#liveCaptureStatus[role="status"][aria-live="polite"]').count(), 1);
    assert.equal(await page.locator('#unverifiedAdvancedCommands p.note').count(), 1);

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
