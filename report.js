/* Pink Pony launcher - crash and problem reports (1.3.26).
 *
 * WHAT A REPORT IS: the player's own words plus a few files, each cleaned by
 * redact.js and cut to size, shown to the player in full, and sent only when
 * they press Send. Sending goes to the problem-report edge function, which
 * keeps it until the Discord bot posts it in the staff channel. There is no
 * webhook or bot token in the launcher.
 *
 * THE FILES, whichever of them exist:
 *   crash-report.txt / hs_err.log  the newest crash report of that game
 *   game-output.log                what the game printed before it crashed
 *                                  (kept in memory while it runs, see main.js)
 *   latest.log                     the game's own log
 *   kept-game-output.log           the game log the launcher keeps ("Keep logs"),
 *                                  launcher.log in the game folder
 *   updater.log                    the launcher's own update log
 *   mod-settings.json              Pink Pony's mod settings, typed text taken out
 *   launcher-settings.json         memory, window, shaders... never the code
 *
 * CRASHES BETWEEN RUNS: reports.json in the launcher's folder remembers a
 * crash nobody has answered yet (and keeps what the game printed next to it),
 * so the launcher can ask about it the next time it opens. A crash the
 * launcher never saw - the game outlived a closed launcher - is found by a
 * crash report newer than the last one the player was asked about.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const { redact, trim, lastPart, modSettings } = require('./redact');

const KB = 1024;
const LIMITS = {
  'crash-report.txt': 200 * KB, 'hs_err.log': 200 * KB, 'game-output.log': 300 * KB, 'latest.log': 300 * KB,
  'kept-game-output.log': 200 * KB, 'updater.log': 24 * KB, 'mod-settings.json': 60 * KB, 'launcher-settings.json': 8 * KB
};
/* Crash files keep their start (the error) as well as their end; logs keep only their end. */
const KEEP_START = { 'crash-report.txt': 60, 'hs_err.log': 60 };
const WEEK = 7 * 86400_000;

function read(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }
function mtime(file) { try { return fs.statSync(file).mtimeMs; } catch { return 0; } }

function ago(ms) {
  const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** The newest crash report in a game folder, written at or after `since`. */
function newestCrash(gameDir, since) {
  // Crash reports are written to crash-reports; a crash of Java itself leaves
  // hs_err_pid<n>.log in the game folder instead.
  let best = null;
  for (const dir of [path.join(gameDir, 'crash-reports'), gameDir]) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      const report = dir !== gameDir && /^crash-.*\.txt$/i.test(n);
      if (!report && !/^hs_err_pid\d+\.log$/i.test(n)) continue;
      const at = mtime(path.join(dir, n));
      if (at >= since && (!best || at > best.at)) best = { file: path.join(dir, n), at, native: !report };
    }
  }
  return best;
}

/** The client version, from the jar the launcher put in mods/. */
function clientVersion(gameDir) {
  try {
    for (const n of fs.readdirSync(path.join(gameDir, 'mods'))) {
      const m = n.match(/^PinkPony-(.+)-(\d+(?:\.\d+)+)\.jar$/i);
      if (m) return m[1];
    }
  } catch { /* no mods folder yet */ }
  return '';
}

/** Who and what to take out: this PC's names, and every secret we hold. */
function context(secrets) {
  let user = '';
  try { user = os.userInfo().username; } catch { /* some sandboxes have none */ }
  const home = path.basename(os.homedir() || '');
  const list = (secrets || []).filter((s) => typeof s === 'string' && s.length >= 4);
  if (home && home.toLowerCase() !== user.toLowerCase()) list.push(home);
  return { user, pc: process.env.COMPUTERNAME || os.hostname(), secrets: list };
}

/** Every string longer than 16 inside the account's tokens: those are what must never leave. */
function tokenStrings(token) {
  const out = [];
  const walk = (v, depth) => {
    if (depth > 4 || v == null) return;
    if (typeof v === 'string') { if (v.length > 16) out.push(v); return; }
    if (typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(token, 0);
  return out;
}

/**
 * Builds a report for one game folder. Nothing is sent from here.
 *   o.gameDir, o.mc, o.profileName      which game
 *   o.kind                              'crash' | 'problem'
 *   o.crashSince                        a crash report from then on counts (default: a week back)
 *   o.output                            what the game printed (crash only)
 *   o.userData                          the launcher's own folder (updater.log)
 *   o.settings, o.appVersion, o.java, o.secrets
 */
function collect(o) {
  const ctx = context(o.secrets);
  const files = [];
  const add = (id, name, label, text, on = true) => {
    if (text == null || !String(text).trim()) return;
    const max = LIMITS[name] || 100 * KB;
    const head = KEEP_START[name] || 0;
    const raw = String(text).replace(/\r\n/g, '\n');
    const clean = trim(redact(head ? raw : lastPart(raw, max), ctx), max, head);
    files.push({ id, name, label, text: clean, bytes: Buffer.byteLength(clean, 'utf8'), on });
  };

  const crash = newestCrash(o.gameDir, o.crashSince ?? Date.now() - WEEK);
  if (crash) {
    add('crash', crash.native ? 'hs_err.log' : 'crash-report.txt',
        `${crash.native ? 'Java crash file' : 'Crash report'} (${ago(crash.at)})`, read(crash.file));
  }
  if (o.output) add('output', 'game-output.log', 'What the game printed', o.output);
  const latest = path.join(o.gameDir, 'logs', 'latest.log');
  if (mtime(latest) > Date.now() - WEEK) add('latest', 'latest.log', `Game log (${ago(mtime(latest))})`, read(latest));
  const kept = path.join(o.gameDir, 'launcher.log');
  if (mtime(kept) > Date.now() - WEEK) add('kept', 'kept-game-output.log', 'Game output kept by the launcher (Keep logs)', read(kept));
  if (o.userData) add('updater', 'updater.log', 'Launcher update log', read(path.join(o.userData, 'updater.log')));
  const mods = read(path.join(o.gameDir, 'config', 'pinkpony-modules.json'));
  if (mods) add('mods', 'mod-settings.json', 'Mod settings (on/off and numbers only)', modSettings(mods));
  const s = o.settings || {};
  add('settings', 'launcher-settings.json', 'Launcher settings (never your code)', JSON.stringify({
    memoryMb: s.memory, ownJava: !!s.javaPath, ownGameFolder: !!s.gameDir, keepLogs: !!s.keepLogs,
    closeOnLaunch: !!s.closeOnLaunch, fullscreen: !!s.fullscreen,
    window: s.windowWidth ? `${s.windowWidth}x${s.windowHeight}` : 'default',
    betaUpdates: !!s.betaUpdates, cloudSync: !!s.cloudSync, multiGames: s.multiGames !== false,
    sharedSettings: s.sharedSettings !== false, shaders: s.shaders || {},
    profiles: (s.profiles || []).map((p) => ({ id: p.id, mc: p.mc }))
  }, null, 1));

  const meta = {
    client: clientVersion(o.gameDir),
    launcher: String(o.appVersion || ''),
    mc: String(o.mc || ''),
    java: o.java ? String(o.java) : '',
    os: redact(`${os.type()} ${os.release()} ${os.arch()}`, ctx)
  };
  return { files, meta };
}

/** The body the problem-report function takes. Only the files that are ticked. */
function payload({ code, player, kind, message, exit, meta, files, include }) {
  const want = new Set(include || []);
  return {
    action: 'send', code, player, kind: kind === 'crash' ? 'crash' : 'problem', source: 'launcher',
    message: String(message || '').slice(0, 1500),
    client: meta.client, launcher: meta.launcher, mc: meta.mc, java: meta.java, os: meta.os, exit: exit || '',
    files: files.filter((f) => want.has(f.id)).map((f) => ({ name: f.name, text: f.text }))
  };
}

async function send(url, key, body, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: key, Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
    const j = await r.json().catch(() => ({}));
    if (j && typeof j.ok === 'boolean') return j;
    return { ok: false, reason: r.ok ? 'bad_answer' : `http_${r.status}` };
  } catch {
    return { ok: false, reason: 'offline' };
  }
}

// ---- crashes nobody has answered yet ------------------------------------------

function statePath(userData) { return path.join(userData, 'reports.json'); }
function readState(userData) {
  try { return JSON.parse(fs.readFileSync(statePath(userData), 'utf8')) || {}; } catch { return {}; }
}
function writeState(userData, s) {
  const f = statePath(userData);
  try { fs.writeFileSync(f + '.tmp', JSON.stringify(s, null, 1)); fs.renameSync(f + '.tmp', f); } catch { /* never worth failing over */ }
}
function outputFile(userData) { return path.join(userData, 'last-crash-output.log'); }

/** The Java a profile was last started with, for reports made later. */
function rememberJava(userData, profileId, major) {
  const s = readState(userData);
  s.java = { ...(s.java || {}), [profileId]: String(major) };
  writeState(userData, s);
}
function javaOf(userData, profileId) { return readState(userData).java?.[profileId] || ''; }

/** The game ended badly: keep it to ask about, now or the next time the launcher opens. */
function rememberCrash(userData, crash, output) {
  const s = readState(userData);
  s.pending = { ...crash, at: Date.now() };
  writeState(userData, s);
  try {
    if (output) fs.writeFileSync(outputFile(userData), output);
    else fs.rmSync(outputFile(userData), { force: true });
  } catch { /* the report just has one file less */ }
}

/**
 * The crash to ask about, or null. profiles: [{ id, name, mc, dir }].
 * The first time this runs, old crash reports are not asked about.
 */
function pending(userData, profiles) {
  const s = readState(userData);
  if (!s.seenAt) { s.seenAt = Date.now(); writeState(userData, s); }
  if (s.pending) return { ...s.pending, output: read(outputFile(userData)) || '' };
  for (const p of profiles || []) {
    const c = newestCrash(p.dir, s.seenAt + 1);
    if (c) {
      return { profileId: p.id, profileName: p.name, mc: p.mc, gameDir: p.dir, describe: 'crashed', code: '',
               startedAt: c.at - 1, at: c.at, found: true, output: '' };
    }
  }
  return null;
}

/** Asked: whatever the answer, this crash is not asked about again. */
function answered(userData) {
  const s = readState(userData);
  delete s.pending;
  s.seenAt = Date.now();
  writeState(userData, s);
  try { fs.rmSync(outputFile(userData), { force: true }); } catch { /* gone already */ }
}

/** The last part of what the game printed, kept while it runs. */
class Tail {
  constructor(max = 600 * KB) { this.max = max; this.parts = []; this.size = 0; }
  push(text) {
    const s = String(text ?? '');
    this.parts.push(s);
    this.size += s.length;
    while (this.size > this.max && this.parts.length > 1) this.size -= this.parts.shift().length;
  }
  text() { return this.parts.join(''); }
}

module.exports = { collect, payload, send, rememberJava, javaOf, rememberCrash, pending, answered, Tail, tokenStrings, newestCrash };
