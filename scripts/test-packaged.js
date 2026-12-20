/*
 * npm run test:packaged - starts the launcher THE WAY A PLAYER GETS IT, and
 * fails if the main process doesn't come up.
 *
 * WHY: 1.3.26 died on start on every player's PC ("Cannot access 'SB_URL'
 * before initialization") while it ran fine from source. A line read SB_URL
 * before it was declared, but only when app.isPackaged is true - and a
 * launcher started with `electron .` is never packaged. A launcher that dies
 * on start can't update itself out of it, so this is worth checking before
 * every release.
 *
 * WHAT IT DOES
 *   1. Lays out a packaged launcher in a temp folder: Electron renamed to
 *      "Pink Pony.exe" (that, not electron.exe, is what makes isPackaged
 *      true) with resources\app holding only the files package.json's
 *      build.files would ship - so a file missing from that list fails here
 *      too.
 *      Or, with --built, uses dist\win-unpacked from `npm run dist` as it is.
 *   2. Starts it with its own --user-data-dir in that temp folder: your own
 *      launcher's settings, accounts and single-instance lock are never
 *      touched. Chromium's network is pointed at a closed port, so the update
 *      check can't download or install anything.
 *   3. Through the debugging port: the window has to load, window.pp has to
 *      be there, and the version and report-pending calls (main process
 *      round trips) have to answer.
 *   4. Closes it and deletes the temp folder.
 *
 * Electron: node_modules\electron\dist, or set ELECTRON_DIST to a folder
 * holding electron.exe of the same version (32.x).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PKG = require(path.join(ROOT, 'package.json'));
const BUILT = process.argv.includes('--built');
const WAIT_MS = 30000;

function fail(msg) { console.error('FAIL ' + msg); process.exitCode = 1; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The files electron-builder ships: exact names and "dir/**\/*" from build.files. */
function shipped() {
  const out = ['package.json'];
  for (const pat of PKG.build.files) {
    if (pat.startsWith('!')) continue;
    if (pat.endsWith('/**/*')) {
      const dir = pat.slice(0, -5);
      const walk = (d) => {
        for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
          const rel = path.posix.join(d, e.name);
          if (e.isDirectory()) walk(rel); else if (!rel.endsWith('.map')) out.push(rel);
        }
      };
      walk(dir);
    } else {
      out.push(pat);
    }
  }
  return out;
}

function layout(tmp) {
  if (BUILT) {
    const exe = path.join(ROOT, 'dist', 'win-unpacked', 'Pink Pony.exe');
    if (!fs.existsSync(exe)) throw new Error('no dist\\win-unpacked\\Pink Pony.exe - run npm run dist first');
    return exe;
  }
  const dist = process.env.ELECTRON_DIST || path.join(ROOT, 'node_modules', 'electron', 'dist');
  if (!fs.existsSync(path.join(dist, 'electron.exe'))) {
    throw new Error(`no electron.exe in ${dist} - run "npm rebuild electron", or set ELECTRON_DIST`);
  }
  const app = path.join(tmp, 'app');
  fs.cpSync(dist, app, { recursive: true });
  fs.renameSync(path.join(app, 'electron.exe'), path.join(app, 'Pink Pony.exe'));
  fs.rmSync(path.join(app, 'resources', 'default_app.asar'), { force: true });
  const res = path.join(app, 'resources', 'app');
  for (const f of shipped()) {
    const from = path.join(ROOT, f);
    if (!fs.existsSync(from)) throw new Error(`build.files lists ${f}, which does not exist`);
    fs.mkdirSync(path.dirname(path.join(res, f)), { recursive: true });
    fs.copyFileSync(from, path.join(res, f));
  }
  // Dependencies as they are (a junction: nothing is copied or changed).
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(res, 'node_modules'), 'junction');
  return path.join(app, 'Pink Pony.exe');
}

function getJson(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (r) => {
      let b = '';
      r.on('data', (c) => { b += c; });
      r.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-packaged-'));
  let child;
  let log = '';
  try {
    const exe = layout(tmp);
    const port = 9400 + Math.floor(Math.random() * 400);
    console.log(`starting ${BUILT ? 'dist\\win-unpacked' : 'a packaged copy of the source'} (${PKG.version})`);
    child = spawn(exe, [
      `--user-data-dir=${path.join(tmp, 'userdata')}`,
      `--remote-debugging-port=${port}`,
      '--proxy-server=127.0.0.1:9'          // no update can be downloaded by this copy
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (d) => { log += d; });
    child.stderr.on('data', (d) => { log += d; });
    let exited = null;
    child.on('exit', (code) => { exited = code; });

    let page = null;
    for (let t = 0; t < WAIT_MS && !page; t += 500) {
      await sleep(500);
      if (/Uncaught Exception|A JavaScript error occurred/i.test(log)) break;
      if (exited !== null) break;
      try { page = (await getJson(port, '/json/list')).find((x) => x.type === 'page' && /index\.html/.test(x.url)); } catch { /* not up yet */ }
    }
    if (!page) {
      fail(`the window never loaded${exited !== null ? ` (exited with ${exited})` : ''}`);
      const err = log.match(/(Uncaught Exception[\s\S]{0,400}|\w*Error:[^\n]*)/);
      if (err) console.error('  ' + err[0].split('\n').slice(0, 4).join('\n  '));
      else console.error('  An error in the main process shows as a box on screen, not here - start it by hand to read it.');
      return;
    }

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (m) => { const d = JSON.parse(m.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
    const ev = (expression) => new Promise((r) => {
      const n = ++id;
      waiting.set(n, (d) => r(d.result?.result?.value));
      ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    let ready = false;
    for (let t = 0; t < 10000 && !ready; t += 250) { ready = await ev(`typeof window.pp === 'object'`); if (!ready) await sleep(250); }
    if (!ready) { fail('window.pp (the preload bridge) is missing'); ws.close(); return; }
    const version = await ev(`window.pp.appVersion()`);
    if (version !== PKG.version) fail(`app-version answered ${JSON.stringify(version)}, not ${PKG.version}`);
    const pending = await ev(`window.pp.reportPending().then((p) => p === null ? 'none' : 'some')`);
    if (pending !== 'none') fail(`report-pending answered ${JSON.stringify(pending)} on a fresh install`);
    const settings = await ev(`window.pp.settingsRead().then((s) => !!s && typeof s.termsVersion)`);
    if (settings !== 'string') fail(`settings-read answered ${JSON.stringify(settings)}`);
    ws.close();
    if (/Uncaught Exception|A JavaScript error occurred/i.test(log)) fail('the main process logged an uncaught exception');
    if (!process.exitCode) console.log(`PASS the packaged launcher ${version} starts: window, bridge, version, reports and settings all answer`);
  } catch (e) {
    fail(e.message);
  } finally {
    if (child && child.exitCode === null) {
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
    }
    await sleep(1000);
    // The node_modules link first, on its own, so that deleting the temp folder
    // can never reach into the real node_modules it points at.
    const link = path.join(tmp, 'app', 'resources', 'app', 'node_modules');
    let linked = false;
    try { linked = fs.lstatSync(link).isSymbolicLink(); } catch { /* never made */ }
    if (linked) { try { fs.unlinkSync(link); } catch { try { fs.rmdirSync(link); } catch { /* checked below */ } } }
    if (fs.existsSync(link)) console.error(`left ${tmp} in place: could not remove its node_modules link`);
    else { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* Windows can hold a file for a moment */ } }
  }
}

main();
