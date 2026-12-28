/**
 * Chat page diagnostic: load timings, console/network errors, theme, a mocked
 * send, and IndexedDB history after reload.
 *
 * Read-only: every non-GET request is aborted or answered in the browser, so no
 * database row is written and no model is needed.
 *
 *   PLAYWRIGHT_SKIP_GLOBAL_SETUP=true npx playwright test tests/e2e/chat-page-diagnostic.spec.ts \
 *     --project=chromium --reporter=list
 *
 * CHAT_DIAG_OUT sets the folder for chat-diagnostic.json and screenshots.
 * Timings come from whatever server is running; a Vite dev server is much slower than a build.
 */
import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';

test.use({ serviceWorkers: 'block' });

const OUT = process.env.CHAT_DIAG_OUT ?? 'test-results/chat-diagnostic';
const report: Record<string, unknown> = {};

const CAPABILITIES = {
  ollama: true, generation: true, embedding: true, rag: true, postgres: true, redis: true,
  ragEnabled: true, serverReady: true, models: ['mock'], latencyMs: 1, ts: new Date(0).toISOString(),
};

const ANSWER = 'Mocked answer: see Cal. Code Civ. Proc. § 337.';
const SSE_BODY = [
  { status: 'streaming', content: 'Mocked answer:', source: 'server-generation' },
  { status: 'done', content: ANSWER, source: 'server-generation', confidence: 0.5, contextUsed: ['CCP 337'] },
]
  .map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`)
  .join('');

function watch(page: Page) {
  const signals = {
    consoleErrors: [] as string[],
    pageErrors: [] as string[],
    badResponses: [] as string[],
    failedRequests: [] as string[],
    blockedWrites: [] as string[],
  };
  page.on('console', (m) => m.type() === 'error' && signals.consoleErrors.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => signals.pageErrors.push(e.message.slice(0, 300)));
  page.on('response', (r) => r.status() >= 400 && signals.badResponses.push(`${r.status()} ${r.url()}`));
  page.on('requestfailed', (r) => signals.failedRequests.push(`${r.failure()?.errorText} ${r.url()}`));
  return signals;
}

/** Block all writes. Routes added later take priority, so mocks still answer. */
async function blockWrites(page: Page, blocked: string[]) {
  await page.route('**/*', (route) => {
    const request = route.request();
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    blocked.push(`${request.method()} ${new URL(request.url()).pathname}`);
    return route.abort();
  });
}

async function timedVisit(page: Page, url: string, ready: string) {
  const started = Date.now();
  await page.goto(url, { waitUntil: 'load' });
  await page.locator(ready).waitFor({ state: 'visible' });
  const readyMs = Date.now() - started;
  await page.waitForLoadState('networkidle').catch(() => {});
  const idleMs = Date.now() - started;
  const timing = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    return {
      ttfbMs: Math.round(nav.responseStart),
      domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
      loadMs: Math.round(nav.loadEventEnd),
      fcpMs: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1),
      requests: resources.length,
      scripts: resources.filter((r) => r.initiatorType === 'script' || r.name.includes('.js')).length,
      transferredKB: Math.round(resources.reduce((sum, r) => sum + r.transferSize, 0) / 1024),
    };
  });
  return { ...timing, inputVisibleMs: readyMs, networkIdleMs: idleMs };
}

function readHistory(page: Page, chatId: string) {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('deeds-ai-cache');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const stores = Array.from(db.objectStoreNames);
    const rows = await new Promise<Array<{ role: string; content: string }>>((resolve, reject) => {
      const get = db.transaction('chatHistory').objectStore('chatHistory').index('chatId').getAll(id);
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    const version = db.version;
    db.close();
    return { version, stores, rows: rows.map((r) => ({ role: r.role, content: r.content })) };
  }, chatId);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => mkdirSync(OUT, { recursive: true }));
test.afterAll(() => writeFileSync(path.join(OUT, 'chat-diagnostic.json'), JSON.stringify(report, null, 2)));

test('load timings, errors and theme', async ({ page }) => {
  const signals = watch(page);
  await blockWrites(page, signals.blockedWrites);
  const chatId = `pw-diag-load-${Date.now()}`;

  report.firstVisit = await timedVisit(page, `/chat/${chatId}`, '[data-testid="chat-input"]');
  report.reload = await timedVisit(page, `/chat/${chatId}`, '[data-testid="chat-input"]');

  report.theme = await page.evaluate(() => {
    const style = (selector: string) => {
      const el = document.querySelector(selector);
      if (!el) return null;
      const s = getComputedStyle(el);
      return { background: s.backgroundColor, color: s.color, font: s.fontFamily.slice(0, 80) };
    };
    const input = document.querySelector('[data-testid="chat-input"]')!;
    return {
      dataTheme: document.documentElement.getAttribute('data-theme'),
      body: style('body'),
      shell: style('.app-shell'),
      chatWindow: style('.chat-window'),
      input: style('[data-testid="chat-input"]'),
      send: style('[data-testid="chat-send"]'),
      bitsElements: document.querySelectorAll('[data-button-root], [data-dialog-content], [data-dialog-trigger], [data-tabs-root]').length,
      inputLabelled: !!(input.getAttribute('aria-label') || input.getAttribute('aria-labelledby') || (input as HTMLInputElement).labels?.length),
      chatWindowAriaLive: document.querySelector('.chat-window')?.getAttribute('aria-live') ?? null,
    };
  });
  await page.screenshot({ path: path.join(OUT, 'chat-empty.png'), fullPage: true });

  report.realCapabilities = await page.evaluate(async () => {
    const res = await fetch('/api/health/capabilities');
    const body = await res.json().catch(() => ({}));
    return { status: res.status, serverReady: body.serverReady, generation: body.generation, embedding: body.embedding };
  });

  report.loadSignals = signals;
  expect.soft(signals.pageErrors, 'uncaught page errors').toEqual([]);
});

test('mocked send is shown, stored in IndexedDB and restored after reload', async ({ page }) => {
  const signals = watch(page);
  await blockWrites(page, signals.blockedWrites);
  await page.route('**/api/health/capabilities', (route) => route.fulfill({ json: CAPABILITIES }));
  let sent: Record<string, unknown> | null = null;
  await page.route('**/api/sse/chat', (route) => {
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: SSE_BODY });
  });

  // The app swallows IndexedDB write errors, so record them here.
  await page.addInitScript(() => {
    const errors: string[] = ((window as any).__idbErrors = []);
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (this: IDBObjectStore, ...args: Parameters<typeof add>) {
      try {
        return add.apply(this, args);
      } catch (error) {
        errors.push(`${this.name}: ${(error as Error).name}: ${(error as Error).message}`);
        throw error;
      }
    };
  });

  const chatId = `pw-diag-send-${Date.now()}`;
  await page.goto(`/chat/${chatId}?server=1`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const input = page.getByTestId('chat-input');
  await input.fill('What is the limitation period for a written contract?');
  const started = Date.now();
  await input.press('Enter');
  await expect(page.getByTestId('chat-message').filter({ hasText: ANSWER })).toBeVisible();
  report.mockedReplyMs = Date.now() - started;
  report.sentBody = sent;
  await expect.soft(page.getByTestId('citations')).toContainText('CCP 337');
  await expect.soft(page.getByTestId('chat-send')).toBeEnabled();
  await page.screenshot({ path: path.join(OUT, 'chat-answer.png'), fullPage: true });

  // WCAG contrast of chat text against the backgrounds actually painted behind it.
  const contrast = await page.evaluate(() => {
    const rgba = (value: string) => {
      const [r, g, b, a = 1] = (value.match(/[\d.]+/g) ?? []).map(Number);
      return [r, g, b, a];
    };
    const over = (top: number[], base: number[]) => base.map((v, i) => top[i] * top[3] + v * (1 - top[3]));
    const luminance = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (el: Element) => {
      const chain: Element[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) chain.unshift(node);
      const background = chain.reduce((bg, node) => over(rgba(getComputedStyle(node).backgroundColor), bg), [255, 255, 255]);
      const [a, b] = [luminance(over(rgba(getComputedStyle(el).color), background)), luminance(background)].sort((x, y) => y - x);
      return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100;
    };
    const selectors = ['.chat-window strong', '.citations strong', '.citation', '.confidence', '.attachment-label'];
    return Object.fromEntries(selectors.map((s) => [s, document.querySelector(s) ? ratio(document.querySelector(s)!) : null]));
  });
  report.contrast = contrast;
  for (const [selector, value] of Object.entries(contrast)) {
    if (value !== null) expect.soft(value, `contrast of ${selector}`).toBeGreaterThanOrEqual(4.5);
  }

  await expect
    .configure({ soft: true })
    .poll(async () => (await readHistory(page, chatId)).rows.map((r) => r.role), { timeout: 5000 })
    .toContain('assistant');
  report.indexedDb = await readHistory(page, chatId);
  report.indexedDbErrors = await page.evaluate(() => (window as any).__idbErrors);
  expect.soft(report.indexedDbErrors, 'IndexedDB write errors').toEqual([]);

  await page.reload();
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect.soft(page.getByTestId('chat-message').filter({ hasText: ANSWER })).toBeVisible();
  report.messagesAfterReload = await page.getByTestId('chat-message').count();
  report.citationsAfterReload = await page.getByTestId('citations').count();

  report.sendSignals = signals;
  expect.soft(signals.pageErrors, 'uncaught page errors').toEqual([]);
});
