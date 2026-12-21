/*
 * npm run test:reports - what a problem report keeps of each file (1.3.29).
 *
 * The case that started it: a report's updater.log opened on lines from
 * months before ("Update for version 1.2.7 is not available") because the
 * trim kept the first 60 lines, and the newest lines were cut. Logs must keep
 * their end; crash reports keep their start (the error) and end. Every file
 * must be named and labelled for what it is.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { trim, lastPart } = require('../redact');
const report = require('../report');

let pass = 0, fail = 0;
function ok(cond, what) {
  if (cond) pass++; else { fail++; console.log('FAIL', what); }
}
const bytes = (s) => Buffer.byteLength(s, 'utf8');

// trim: logs keep the end
const big = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join('\n');
let t = trim(big, 4000);
ok(bytes(t) <= 4000, 'trimmed log fits');
ok(t.endsWith('line 4999'), 'trimmed log ends on the newest line');
ok(!t.includes('\nline 0\n') && !t.startsWith('line 0'), 'trimmed log does not keep the oldest lines');
ok(/^\[\.\.\. \d+ older lines cut - the newest lines are below \.\.\.\]\n/.test(t), 'trimmed log says at the top how much was cut');
const cut = Number(t.match(/\d+/)[0]);
ok(cut + t.split('\n').length - 1 === 5000, 'the cut count is right');

// trim: crash reports keep start and end
t = trim(big, 4000, 60);
ok(bytes(t) <= 4000 && t.startsWith('line 0\n') && t.endsWith('line 4999') && /\[\.\.\. \d+ lines cut \.\.\.\]/.test(t),
  'crash-style trim keeps the start and the end');
ok(trim('short', 4000) === 'short', 'a small file is untouched');

// lastPart: cut at a line start, the partial line dropped
const lp = lastPart(`${'x'.repeat(50)}\nSECRETHALF${'y'.repeat(30)}\nkeep 1\nkeep 2`, 10);
ok(!lp.includes('SECRETHALF') || lp.startsWith('SECRETHALF'), 'lastPart never starts in the middle of a line');
ok(lp.endsWith('keep 2'), 'lastPart keeps the end');

// collect: a fake game folder and launcher folder
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-reports-'));
try {
  const game = path.join(tmp, 'game');
  const ud = path.join(tmp, 'userdata');
  fs.mkdirSync(path.join(game, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(game, 'crash-reports'), { recursive: true });
  fs.mkdirSync(ud, { recursive: true });

  // updater.log: months of old lines, then today's
  const old = Array.from({ length: 3000 }, (_, i) =>
    `[2026-09-30T03:${String(i % 60).padStart(2, '0')}:00.000Z] Update for version 1.2.7 is not available (latest version: 1.2.7)`);
  const today = Array.from({ length: 40 }, (_, i) => `[2026-12-20T23:${String(i).padStart(2, '0')}:00.000Z] checking for update ${i}`);
  fs.writeFileSync(path.join(ud, 'updater.log'), [...old, ...today].join('\r\n'));

  // the launcher's kept game log, 400 KB of chat with the crash at the end
  const chat = Array.from({ length: 8000 }, (_, i) => `[12:00:00] [Client thread/INFO]: [CHAT] message number ${i} padding padding`);
  chat.push('[23:59:59] [Client thread/ERROR]: the newest line THE-END');
  fs.writeFileSync(path.join(game, 'launcher.log'), chat.join('\n'));

  // latest.log, also big
  fs.writeFileSync(path.join(game, 'logs', 'latest.log'),
    [...Array.from({ length: 9000 }, (_, i) => `[12:00:00] [main/INFO]: loading ${i} padding padding padding`), 'LATEST-NEWEST'].join('\n'));

  // a crash report bigger than its limit: the description is at the start
  fs.writeFileSync(path.join(game, 'crash-reports', 'crash-2026-12-20_23.59.59-client.txt'),
    ['---- Minecraft Crash Report ----', 'Description: Unexpected error', 'java.lang.NullPointerException: CRASH-CAUSE',
     ...Array.from({ length: 6000 }, (_, i) => `\tat some.Class.method${i}(Class.java:${i}) padding padding`), 'CRASH-END'].join('\n'));

  const r = report.collect({
    gameDir: game, mc: '1.8.9', kind: 'crash', userData: ud, output: 'the game printed this',
    settings: { memory: 4096, keepLogs: true }, appVersion: '1.3.29', java: '8', secrets: []
  });
  const by = Object.fromEntries(r.files.map((f) => [f.id, f]));

  const up = by.updater;
  ok(up && up.name === 'updater.log' && up.label === 'Launcher update log', 'updater.log is named and labelled as the update log');
  ok(up && up.text.trimEnd().endsWith('checking for update 39'), 'updater.log keeps the newest line');
  ok(up && today.every((l) => up.text.includes(l)), "updater.log keeps all of today's lines");
  ok(up && up.text.startsWith('[... '), 'updater.log starts with the cut note, not September');
  ok(up && up.bytes <= 24 * 1024, 'updater.log is at most 24 KB');

  const kept = by.kept;
  ok(kept && kept.name === 'kept-game-output.log', 'the kept game log is not called launcher.log any more');
  ok(kept && /Game output kept by the launcher/.test(kept.label), 'the kept game log is labelled as the game output');
  ok(kept && kept.text.endsWith('THE-END'), 'kept game log keeps its newest line');
  ok(kept && !kept.text.includes('message number 0 '), 'kept game log drops the oldest lines');
  ok(kept && kept.bytes <= 200 * 1024, 'kept game log is at most 200 KB');

  const latest = by.latest;
  ok(latest && latest.name === 'latest.log' && latest.text.endsWith('LATEST-NEWEST'), 'latest.log keeps its newest line');

  const crash = by.crash;
  ok(crash && crash.name === 'crash-report.txt', 'crash report named crash-report.txt');
  ok(crash && crash.text.includes('CRASH-CAUSE') && crash.text.startsWith('---- Minecraft Crash Report ----'), 'crash report keeps its start (the error)');
  ok(crash && crash.text.endsWith('CRASH-END') && crash.bytes <= 200 * 1024, 'crash report keeps its end and fits');

  ok(by.output && by.output.name === 'game-output.log', 'game-output.log is the game output');
  ok(by.settings && by.settings.name === 'launcher-settings.json', 'launcher settings named right');
  const names = r.files.map((f) => f.name);
  ok(new Set(names.map((n) => n.toLowerCase())).size === names.length, 'no two files share a name');
  ok(names.every((n) => /^[A-Za-z0-9._-]{1,64}$/.test(n)), 'every name passes the server name check');

  // a secret just past the cut point is still cleaned
  const user = os.userInfo().username;
  if (user && user.length >= 3) {
    fs.writeFileSync(path.join(ud, 'updater.log'),
      [...old, `C:\\Users\\${user}\\AppData\\Local\\pinkpony-launcher-updater newest`].join('\n'));
    const r2 = report.collect({ gameDir: game, mc: '1.8.9', kind: 'problem', userData: ud, settings: {}, appVersion: '1.3.29', secrets: [] });
    const u2 = r2.files.find((f) => f.id === 'updater');
    ok(u2 && u2.text.includes('pinkpony-launcher-updater newest') && !new RegExp(`\\\\${user}\\\\`, 'i').test(u2.text),
      'the Windows user name is still taken out of the newest lines');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
