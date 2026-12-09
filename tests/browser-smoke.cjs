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
    await page.locator('#analysis-energy > summary').click();
    await page.locator('#analysis-quality > summary').click();
    await page.locator('#historyBackfillPanel > summary').click();
    const explanationChecks = [
      ['#diagnostic', 'Comment lire le diagnostic ?', 'Les constats reposent sur l’historique sélectionné'],
      ['#reglages', 'Fonctionnement de la synchronisation', 'La synchronisation historique démarre automatiquement'],
      ['#historyBackfillPanel', 'Comprendre les limites du rattrapage', 'La VMI transmet son flux historique'],
      ['#analyses', 'Comment fonctionne la période d’analyse ?', 'La période du diagnostic suit la sélection ci-dessus'],
      ['#analysis-temporal', 'Méthode et limites des comparaisons temporelles', 'Les médianes quotidiennes et saisonnières reposent'],
      ['#analysis-speeds', 'Comment interpréter la comparaison ?', 'Les résultats décrivent les périodes observées'],
      ['#analysis-energy', 'Comment est calculée cette estimation ?', 'Le calcul utilise le débit exporté en m³/h'],
      ['#historique', 'Comment lire les graphiques ?', 'Utilise les cases « Séries affichées »'],
      ['#historique', 'Comprendre les états et le débit', 'Les états identiques successifs sont dédupliqués'],
      ['#donnees', 'Interpréter les liens d’archive', 'Cela signifie seulement que sa provenance n’est pas reliée'],
      ['#donnees', 'Archivage et fonctionnement de l’import', 'Le fichier source est archivé séparément des relevés normalisés'],
      ['#analyses', 'Conservation et provenance des données', 'Les graphiques, les fichiers sources archivés'],
      ['#historique', 'Chronologie et relevés détaillés', 'La chronologie est la vue principale']
    ];
    for (const [sectionSelector, summaryText, bodyText] of explanationChecks) {
      const disclosure = page.locator(sectionSelector).locator('details.explanation-details').filter({ hasText: summaryText });
      assert.equal(await disclosure.count(), 1, `L’explication « ${summaryText} » est présente.`);
      assert.equal(await disclosure.getAttribute('open'), null, `L’explication « ${summaryText} » est repliée par défaut.`);
      const paragraph = disclosure.locator('p').filter({ hasText: bodyText });
      assert.equal(await paragraph.count(), 1, `Le contenu « ${summaryText} » est conservé.`);
      assert.equal(await paragraph.isVisible(), false, `Le détail « ${summaryText} » est masqué par défaut.`);
      await disclosure.locator(':scope > summary').click();
      assert.equal(await paragraph.isVisible(), true, `Le détail « ${summaryText} » devient lisible à la demande.`);
      await disclosure.locator(':scope > summary').click();
      assert.equal(await paragraph.isVisible(), false, `Le détail « ${summaryText} » peut être refermé.`);
    }
    assert.equal(await page.locator('[data-info-tooltip]').count(), 0, 'Aucun paragraphe long n’est réduit à une bulle isolée.');
    assert.equal(await page.locator('details.info-tooltip').count(), 0, 'Les anciennes bulles de paragraphes ne sont plus utilisées.');
    const manualSafetyNote = page.locator('#diagnostic > p.note').filter({ hasText: 'Toute modification de réglage reste manuelle.' });
    assert.equal(await manualSafetyNote.count(), 1);
    assert.equal(await manualSafetyNote.isVisible(), true, 'La règle de commande manuelle reste immédiatement visible.');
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
