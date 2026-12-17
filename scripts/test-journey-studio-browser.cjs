'use strict';
/* global document, innerWidth, innerHeight */
const assert = require('node:assert/strict');
const { mkdir } = require('node:fs/promises');
const { join } = require('node:path');

async function exerciseJourney({ origin, password, capture, chromium }) {
  const base = '/api/inbox-journey';
  const legacy = '/jornada?modo=edicao&voltar=%2Fsupervisor%2Fregras.html';
  const browser = await chromium.launch({
    executablePath: process.env.TR_CHROMIUM || undefined,
  });
  const errors = [];
  const text = 'Qual serviço você procura?\nEscolha uma opção para continuar.';
  const capturePage = async (page, name) => {
    if (capture) {
      await mkdir(capture, { recursive: true });
      await page.screenshot({ path: join(capture, name) });
    }
  };
  async function contextFor(user, role) {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width: 1366, height: 650 },
      extraHTTPHeaders: { Origin: origin },
    });
    const response = await context.request.post('/auth/login', {
      data: {
        fkname: user,
        fkpass: password,
        app: role,
      },
    });
    assert.equal(response.status(), 200);
    return context;
  }
  async function overview(context) {
    const response = await context.request.get(base);
    assert.equal(response.status(), 200);
    return response.json();
  }
  async function field(page, node) {
    await page.locator(`.flow-card[data-node-id="${node}"]`).click();
    return page.locator('#nodes [open] textarea');
  }
  async function checkViewport(page, desktop) {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      true,
    );
    if (desktop) {
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1),
        true,
      );
      const panel = await page.locator('#flow-inspector').boundingBox();
      if (panel) assert.ok(panel.y + panel.height <= (await page.viewportSize()).height + 1);
    }
  }
  try {
    const manager = await contextFor('gestor', 2);
    const first = await manager.newPage();
    const second = await manager.newPage();
    for (const page of [first, second]) {
      page.setDefaultTimeout(12000);
      page.on('pageerror', (error) => errors.push(error));
      await page.goto(legacy);
      await page.locator('.flow-card').first().waitFor();
    }
    assert.equal(
      await first.locator('.lm-rail-links [aria-current="page"]').getAttribute('href'),
      '/jornada?modo=edicao',
    );
    assert.equal(await first.locator('#journey-back,.journey-context-bar').count(), 0);
    await checkViewport(first, true);
    const heading = await field(first, 'servico');
    await heading.fill(text);
    await first.getByRole('button', { name: 'Salvar rascunho' }).click();
    await first
      .locator('#notice')
      .filter({ hasText: /Rascunho salvo/ })
      .waitFor();
    await first.reload();
    await first.locator('.flow-card').first().waitFor();
    assert.equal(await (await field(first, 'servico')).inputValue(), text);
    await checkViewport(first, true);
    await capturePage(first, 'Retorna-PR24-Editor.png');

    const before = await overview(manager);
    const preview = first.waitForResponse((response) => response.url().endsWith('/simulate'));
    await first.getByRole('button', { name: 'Simulação' }).click();
    const opening = await preview;
    const simulated = await opening.json();
    assert.equal(opening.status(), 200, JSON.stringify(simulated));
    assert.equal(simulated.status, 'waiting', JSON.stringify(simulated));
    await first
      .locator('#simulation-turns')
      .getByText(before.draft.greeting, { exact: true })
      .waitFor();
    await first.getByRole('button', { name: 'Agendar', exact: true }).click();
    await first
      .locator('#simulation-turns')
      .getByText(/Qual serviço você procura/)
      .waitFor();
    const answer = first.locator('#simulation-answer');
    await answer.fill('consulta');
    await answer.press('Shift+Enter');
    assert.match(await answer.inputValue(), /\n/);
    await answer.fill('consulta');
    await answer.press('Enter');
    await first
      .locator('#simulation-turns')
      .getByText(/Qual unidade/)
      .waitFor();
    await first.getByRole('button', { name: 'Centro', exact: true }).click();
    await first
      .locator('#simulation-result')
      .filter({ hasText: /Recepção/ })
      .waitFor();
    await checkViewport(first, true);
    await capturePage(first, 'Retorna-PR24-Simulacao.png');
    await first.getByRole('button', { name: 'Reiniciar conversa' }).click();
    await first.getByRole('button', { name: 'Segunda via', exact: true }).click();
    await first
      .locator('#simulation-result')
      .filter({ hasText: /Financeiro/ })
      .waitFor();
    await first.getByRole('button', { name: 'Reiniciar conversa' }).click();
    await answer.fill('9');
    await answer.press('Enter');
    await first
      .locator('#simulation-turns [data-speaker="bot"]')
      .last()
      .getByText(/Escolha uma opção/)
      .waitFor();
    await answer.fill('9');
    await answer.press('Enter');
    await first
      .locator('#simulation-result')
      .filter({ hasText: /Limite de tentativas/ })
      .waitFor();
    await first.getByRole('button', { name: 'Reiniciar conversa' }).click();
    await answer.fill('texto sem correspondência');
    await answer.press('Enter');
    await first
      .locator('#simulation-result')
      .filter({ hasText: /Texto livre para revisão/ })
      .waitFor();
    assert.equal((await overview(manager)).publishedVersion, before.publishedVersion);
    assert.equal((await overview(manager)).revision, before.revision);

    await first.getByRole('button', { name: 'Publicação', exact: true }).click();
    await first.getByRole('button', { name: 'Publicar rascunho salvo' }).click();
    await first.getByRole('button', { name: 'Confirmar publicação' }).click();
    await first
      .locator('#notice')
      .filter({ hasText: /Vers.o [0-9]+ publicada/ })
      .waitFor();
    const published = await overview(manager);
    const localEdit = 'Edição local da segunda aba.\nPreservar este texto.';
    await (await field(second, 'servico')).fill(localEdit);
    await second.getByRole('button', { name: 'Publicação', exact: true }).click();
    const historic = await second
      .locator('#version-history li:not([data-current]) button')
      .first()
      .textContent();
    await second.getByRole('button', { name: historic, exact: true }).click();
    const stale = second.waitForResponse((r) => r.url().endsWith('/restore') && r.status() === 409);
    await second.getByRole('button', { name: 'Confirmar reativação' }).click();
    await stale;
    await second
      .locator('#notice')
      .filter({ hasText: /mudou em outra aba|Outra aba salvou/ })
      .waitFor();
    assert.equal((await overview(manager)).publishedVersion, published.publishedVersion);
    assert.deepEqual((await overview(manager)).draft, published.draft);
    await second.getByRole('button', { name: 'Editor', exact: true }).click();
    assert.equal(await second.locator('#nodes [open] textarea').inputValue(), localEdit);
    assert.equal(await second.locator('#save-draft').isDisabled(), true);
    await first.getByRole('button', { name: 'Reativar versão ' + before.publishedVersion }).click();
    await first.getByRole('button', { name: 'Confirmar reativação' }).click();
    await first
      .locator('#notice')
      .filter({ hasText: /Vers.o [0-9]+ reativada/ })
      .waitFor();
    const restored = await overview(manager);
    assert.equal(restored.publishedVersion, before.publishedVersion);
    assert.deepEqual(restored.draft, published.draft);
    assert.deepEqual(restored.versions, published.versions);
    assert.equal(await first.locator('.journey-heading-line').innerText(), 'Fluxo de entrada');
    assert.equal(await first.getByRole('heading', { name: 'Publicação', exact: true }).count(), 0);
    await first.reload();
    await first.getByRole('button', { name: 'Publicação', exact: true }).click();
    await first
      .locator('#version-history [data-current]')
      .getByText('Versão ' + restored.publishedVersion, { exact: true })
      .waitFor();
    assert.equal(await first.locator('#version-history time').count(), restored.versions.length);
    await capturePage(first, 'Retorna-PR24-Publicacao.png');

    await first.setViewportSize({ width: 1280, height: 720 });
    await first.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await first.getByRole('button', { name: 'Editor', exact: true }).click();
    await field(first, 'servico');
    await checkViewport(first, true);
    await capturePage(first, 'Retorna-PR24-Editor-Escuro.png');
    await first.setViewportSize({ width: 390, height: 844 });
    await checkViewport(first, false);
    await first.locator('#nodes [open] .flow-add-option').scrollIntoViewIfNeeded();
    await capturePage(first, 'Retorna-PR24-Editor-Mobile.png');
    await first.getByRole('button', { name: 'Fechar painel' }).press('Escape');
    assert.equal(await first.locator('#flow-inspector').isVisible(), false);
    await first.getByRole('button', { name: 'Abrir navegação' }).click();
    await first.locator('#sidebar a[aria-current="page"]').waitFor();
    await first.locator('#sidebar a[href="/jornada?modo=fila"]').click();
    await first.getByRole('heading', { name: 'Entradas da jornada' }).waitFor();
    assert.equal(
      await first.locator('#sidebar a[aria-current="page"]').getAttribute('href'),
      '/jornada?modo=fila',
    );

    const operator = await contextFor('bia', 3);
    const restricted = await operator.newPage();
    await restricted.goto(legacy);
    await restricted.getByRole('heading', { name: 'Repasses da jornada' }).waitFor();
    assert.equal(await restricted.locator('#journey-editor-bar').isVisible(), false);
    assert.equal(
      await restricted.locator('.lm-sidebar-links a[href="/jornada?modo=edicao"]').count(),
      0,
    );
    assert.deepEqual(errors, []);
    console.log(
      'Jornada no Chromium: editor multilinha, navegação por papel, simulação e reativação confirmados.',
    );
  } finally {
    await browser.close();
  }
}

module.exports = { exerciseJourney };
