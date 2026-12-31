import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'vite';
import { WORKSPACE_BACKUP_MAX_PARTS as parts } from '../src/domain/class2ImportLimits.mjs';

const config = { configFile: false, publicDir: false, envFile: false, logLevel: 'error', resolve: { alias: { '@': resolve('src') } } };

async function heap() {
  const server = await createServer({ ...config, server: { middlewareMode: true, ws: false, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
  try {
    const { densePart } = await server.ssrLoadModule('/scripts/backup-load-fixture.mjs');
    const { createPartsProcessor } = await server.ssrLoadModule('/src/adapters/workspaceBackupProcessing.ts');
    const check = createPartsProcessor();
    for (let i = 1; i <= parts; i++) {
      const input = new TextEncoder().encode(JSON.stringify(densePart(i, true)));
      const result = await check(input, i === parts);
      if (!result.ok || result.value.part !== i) throw new Error(result.diagnostic?.code ?? 'part');
      if (JSON.stringify(result.value) !== new TextDecoder().decode(input)) throw new Error('part content');
    }
    console.log(parts);
  } finally { await server.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--heap') await heap();
  else await measure();
}

export async function runScenario(row, execute) {
  try {
    Object.assign(row, await execute());
  } catch (error) {
    row.errorCode = error?.name === 'TimeoutError' ? 10 : 1;
  }
  row.checkOk = Number(!row.errorCode && row.checkMs < 30_000);
  row.mainOk = Number(!row.errorCode && row.mainMs < 200);
  if (!(row.equal && row.heapOk && row.checkOk && row.mainOk)) process.exitCode = 1;
}

async function measure() {
  const { build } = await import('vite');
  const { chromium, firefox, webkit } = await import('playwright');
  await mkdir('tmp', { recursive: true });
  const test = spawnSync(process.execPath, ['--max-old-space-size=512', import.meta.filename, '--heap'], { encoding: 'utf8', timeout: 180_000, killSignal: 'SIGKILL' });
  const heapOk = Number(test.status === 0 && Number(test.stdout.trim()) === parts);
  const { output } = await build({ ...config, worker: { format: 'es' }, build: { write: false, rolldownOptions: { input: 'scripts/backup-load-browser.mjs' } } });
  const entry = output.find(asset => asset.isEntry);
  const results = [];
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      for (const scenario of ['dicht', 'doppelt', 'katalog']) {
        const row = { browser: engine.name(), version: browser.version(), ram: totalmem(), scenario, parts, heapOk, equal: 0 };
        await runScenario(row, async () => {
          const page = await browser.newPage();
          try { return await run(page, output, entry, scenario); }
          finally { await page.close(); }
        });
        results.push(row);
        console.log(row);
        await writeFile('tmp/backup-load.json', JSON.stringify(results, null, 2));
      }
    } finally { await browser.close(); }
  }
}

async function run(page, output, entry, scenario) {
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (!path) return route.fulfill({ contentType: 'text/html', body: `<script type="module" src="/${entry.fileName}"></script>` });
    if (path === 'catalog.json') return route.fulfill({ path: 'public/data/catalog.json' });
    const asset = output.find(item => item.fileName === path);
    return asset ? route.fulfill({ contentType: 'text/javascript', body: asset.code ?? asset.source }) : route.abort();
  });
  await page.goto('http://localhost/');
  return page.evaluate(name => globalThis.measure(name), scenario);
}
