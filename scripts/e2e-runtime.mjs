#!/usr/bin/env node
// End-to-end conformance run of the offline runners inside a real Chromium.
//   npm run e2e                 -> build harness, run every case
//   npm run e2e -- --grep sleep -> only cases whose name contains "sleep"
//   npm run e2e -- --lang c     -> only that language
//   npm run e2e -- --no-build   -> reuse dist-e2e/
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { CASES } from '../e2e/cases.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? null : (argv[i + 1] ?? true);
};
const PORT = 4199;
const URL_ = `http://localhost:${PORT}/index.html`;

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((p) => existsSync(p));
}

function build() {
  console.log('[e2e] building harness (vite.e2e.config.ts)…');
  const res = spawnSync('npx', ['vite', 'build', '--config', 'vite.e2e.config.ts'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

async function waitForServer(timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(URL_);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('vite preview did not start');
}

function check(c, r) {
  const e = c.expect;
  const problems = [];
  const stdout = r.stdout ?? '';
  const stderr = r.stderr ?? '';
  const all = r.transcript ?? `${stdout}${stderr}`;
  const norm = (s) => s.replace(/\r\n/g, '\n');
  const exit = r.exitCode;

  if (e.exit !== undefined && exit !== e.exit) problems.push(`exit ${exit} != ${e.exit}`);
  if (e.exitNot !== undefined && exit === e.exitNot) problems.push(`exit should not be ${e.exitNot}`);
  if (e.compileError !== undefined && !!r.compileError !== e.compileError)
    problems.push(`compileError=${!!r.compileError} expected ${e.compileError}`);
  if (e.timedOut !== undefined && !!r.timedOut !== e.timedOut)
    problems.push(`timedOut=${!!r.timedOut} expected ${e.timedOut}`);
  if (e.outExact !== undefined && norm(stdout) !== e.outExact)
    problems.push(`stdout != expected\n      got:  ${JSON.stringify(stdout)}\n      want: ${JSON.stringify(e.outExact)}`);
  for (const s of e.out ?? [])
    if (!norm(stdout).includes(s) && !norm(all).includes(s))
      problems.push(`stdout missing ${JSON.stringify(s)}; got ${JSON.stringify(stdout.slice(0, 300))}`);
  for (const s of e.err ?? [])
    if (!norm(stderr).includes(s) && !norm(all).includes(s))
      problems.push(`stderr missing ${JSON.stringify(s)}; got ${JSON.stringify(stderr.slice(0, 400))}`);
  for (const s of e.notOut ?? []) if (norm(stdout).includes(s)) problems.push(`stdout must not contain ${JSON.stringify(s)}`);
  for (const s of e.notErr ?? []) if (norm(stderr).includes(s)) problems.push(`stderr must not contain ${JSON.stringify(s)}`);
  if (e.anyOutput && !e.anyOutput.some((s) => norm(all).includes(s) || norm(`${stdout}${stderr}${r.compileWarnings ?? ''}`).includes(s)))
    problems.push(`none of ${JSON.stringify(e.anyOutput)} visible; got ${JSON.stringify(all.slice(0, 300))}`);
  if (e.outOrder) {
    let pos = 0;
    for (const s of e.outOrder) {
      const i = norm(all).indexOf(s, pos);
      if (i === -1) {
        problems.push(`ordered output missing/out of order at ${JSON.stringify(s)}; transcript=${JSON.stringify(all.slice(0, 400))}`);
        break;
      }
      pos = i + s.length;
    }
  }
  if (e.errorLines) {
    const got = r.errorLines ?? [];
    for (const n of e.errorLines) if (!got.includes(n)) problems.push(`errorLines ${JSON.stringify(got)} missing ${n}`);
  }
  if (e.minRunMs !== undefined && r.wallMs < e.minRunMs) problems.push(`finished in ${r.wallMs}ms (<${e.minRunMs}) — did not really wait`);
  if (e.maxRunMs !== undefined && r.wallMs > e.maxRunMs) problems.push(`took ${r.wallMs}ms (>${e.maxRunMs})`);
  return problems;
}

async function main() {
  if (!argv.includes('--no-build') || !existsSync(path.join(ROOT, 'dist-e2e'))) build();
  const chrome = findChrome();
  if (!chrome) {
    console.error('[e2e] No Chrome/Chromium found. Set CHROME_PATH.');
    process.exit(2);
  }

  const server = spawn('npx', ['vite', 'preview', '--config', 'vite.e2e.config.ts', '--outDir', '../dist-e2e'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
  });
  let exiting = false;
  const stop = () => {
    if (!exiting) {
      exiting = true;
      server.kill();
    }
  };
  process.on('exit', stop);
  process.on('SIGINT', () => {
    stop();
    process.exit(130);
  });

  try {
    await waitForServer();
    const browser = await chromium.launch({
      executablePath: chrome,
      headless: true,
      args: ['--no-sandbox', '--enable-features=SharedArrayBuffer'],
    });
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(`   [pageerror] ${e.message}`));
    await page.goto(URL_);
    await page.waitForFunction(() => document.title === 'ready', null, { timeout: 30000 });
    const env = await page.evaluate(() => ({
      isolated: window.__velora.crossOriginIsolated,
      sab: window.__velora.sab,
    }));
    console.log(`[e2e] crossOriginIsolated=${env.isolated} SharedArrayBuffer stdin=${env.sab}`);

    const grep = flag('grep');
    const lang = flag('lang');
    const cases = CASES.filter((c) => (!grep || c.name.toLowerCase().includes(String(grep).toLowerCase())) && (!lang || c.lang === lang));

    let pass = 0;
    const failures = [];
    for (const c of cases) {
      const t0 = Date.now();
      let r;
      try {
        if (c.mode === 'live') {
          const out = await page.evaluate(
            ([l, code, file, stdin, inputs]) => window.__velora.runInteractive(l, code, file, stdin, inputs, 45000),
            [c.lang, c.code, c.file, c.stdin ?? '', c.inputs ?? []]
          );
          const ex = out.exit ?? { exitCode: -1, stdout: out.stdout, stderr: out.stderr };
          r = {
            ...ex,
            stdout: out.stdout || ex.stdout,
            stderr: out.stderr || ex.stderr,
            transcript: out.transcript,
            wallMs: out.wallMs,
            exitCode: out.timedOutHarness ? -99 : ex.exitCode,
            compileWarnings: ex.compileWarnings,
          };
        } else {
          r = await page.evaluate(
            ([l, code, stdin, file]) => window.__velora.runBatch(l, code, stdin, file),
            [c.lang, c.code, c.stdin ?? '', c.file]
          );
        }
      } catch (err) {
        r = { stdout: '', stderr: String(err), exitCode: -100, wallMs: Date.now() - t0 };
      }
      const problems = check(c, r);
      const ms = `${r.wallMs ?? Date.now() - t0}ms`;
      if (problems.length === 0) {
        pass++;
        console.log(`  PASS  ${c.name}  (${ms})`);
      } else {
        failures.push({ c, problems });
        console.log(`  FAIL  ${c.name}  (${ms})`);
        for (const p of problems) console.log(`        - ${p}`);
      }
    }
    await browser.close();
    console.log(`\n[e2e] ${pass}/${cases.length} passed, ${failures.length} failed`);
    stop();
    process.exit(failures.length ? 1 : 0);
  } catch (err) {
    console.error('[e2e] fatal:', err);
    stop();
    process.exit(1);
  }
}

main();
