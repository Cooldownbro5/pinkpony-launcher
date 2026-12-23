/*
 * npm run test:java - the rules for which Java a version gets (java.js).
 *
 * The case that started it: a 1.8.9 profile with Java 21 on the PATH ran on
 * 21 and crashed in LaunchWrapper. 1.8.9 must get exactly 8; 1.21.1 and 26.x
 * keep "their Java or newer". Last part: on this computer, any real Java 8
 * in the usual places is found and `java -version` agrees it is 8.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const J = require('../java');

let pass = 0, fail = 0;
function ok(cond, what) {
  if (cond) pass++; else { fail++; console.log('FAIL', what); }
}

const N8 = { component: 'jre-legacy', major: 8 };
const N21 = { component: 'java-runtime-delta', major: 21 };
const N25 = { component: 'java-runtime-epsilon', major: 25 };

// fits
ok(J.fits(8, 8), '8 fits 8');
ok(!J.fits(21, 8), '21 does not fit 8 (the LaunchWrapper crash)');
ok(!J.fits(17, 8) && !J.fits(11, 8) && !J.fits(9, 8), '9..17 do not fit 8');
ok(!J.fits(7, 8) && !J.fits(0, 8), '7 and none do not fit 8');
ok(J.fits(21, 21) && J.fits(25, 21), '21 needs 21 or newer');
ok(!J.fits(17, 21) && !J.fits(8, 21), 'older does not fit 21');
ok(J.fits(25, 25) && !J.fits(21, 25), '26.x needs 25');

// pickInstalled - a fake computer
function pc({ path: onPath = 0, settings = {}, files = [] } = {}) {
  const majors = { java: onPath, ...settings };
  return {
    majorOf: (p) => majors[p] ?? (files.find((f) => f.p === p)?.v || 0),
    exists: (p) => files.some((f) => f.p === p)
  };
}
let skippedWith = null;
const skipped = (h) => { skippedWith = h; };

// The reported case: Java 21 on the PATH, nothing set, no runtime yet.
let c = pc({ path: 21 });
ok(J.pickInstalled({ need: N8, ...c, runtimeExe: null, candidates: [] }) === null,
  '1.8.9 with only Java 21 on PATH: download, do not use 21');

// Java 21 picked in Settings: passed over, noted.
skippedWith = null;
c = pc({ path: 21, settings: { 'C:/jdk21/bin/javaw.exe': 21 } });
ok(J.pickInstalled({ need: N8, customPath: 'C:/jdk21/bin/javaw.exe', ...c, candidates: [], skipped }) === null,
  'Settings Java 21 is not used for 1.8.9');
ok(skippedWith === 21, 'skipping the Settings Java is noted with its version');

// Settings Java 8 is used.
c = pc({ path: 21, settings: { 'C:/jdk8/bin/javaw.exe': 8 } });
let r = J.pickInstalled({ need: N8, customPath: 'C:/jdk8/bin/javaw.exe', ...c, candidates: [] });
ok(r && r.path === 'C:/jdk8/bin/javaw.exe' && r.major === 8, 'Settings Java 8 is used for 1.8.9');

// PATH Java 8 is used.
c = pc({ path: 8 });
r = J.pickInstalled({ need: N8, ...c, candidates: [] });
ok(r && r.path === undefined && r.major === 8, 'PATH Java 8 is used');

// Our own downloaded jre-legacy is used before anything else installed.
const rt = 'G:/root/runtime/jre-legacy/bin/javaw.exe';
c = pc({ path: 21, files: [{ p: rt, v: 8 }, { p: 'C:/PF/Adoptium/jdk8/bin/javaw.exe', v: 8 }] });
r = J.pickInstalled({ need: N8, ...c, runtimeExe: rt, candidates: ['C:/PF/Adoptium/jdk8/bin/javaw.exe'] });
ok(r && r.path === rt && r.from === 'runtime', 'downloaded jre-legacy is used');

// An installed Java 8 is found; a candidate that is really 11 is skipped.
c = pc({ path: 21, files: [{ p: 'C:/a/bin/javaw.exe', v: 11 }, { p: 'C:/b/bin/javaw.exe', v: 8 }] });
r = J.pickInstalled({ need: N8, ...c, candidates: ['C:/missing/javaw.exe', 'C:/a/bin/javaw.exe', 'C:/b/bin/javaw.exe'] });
ok(r && r.path === 'C:/b/bin/javaw.exe' && r.from === 'installed', 'installed Java 8 found, a mislabelled 11 skipped');

// 1.21.1 and 26.x are unchanged.
c = pc({ path: 21 });
r = J.pickInstalled({ need: N21, ...c, candidates: [] });
ok(r && r.path === undefined && r.major === 21, '1.21.1 still uses PATH Java 21');
c = pc({ path: 25 });
r = J.pickInstalled({ need: N21, ...c, candidates: [] });
ok(r && r.major === 25, '1.21.1 still takes a newer Java');
c = pc({ path: 21, files: [{ p: 'C:/b/bin/javaw.exe', v: 8 }] });
ok(J.pickInstalled({ need: N25, ...c, candidates: ['C:/b/bin/javaw.exe'] }) === null,
  '26.x with Java 21: download 25 (Java 8 places are not searched)');

// offlineNeed
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-java-'));
try {
  const read = (f) => fs.readFileSync(f, 'utf8');
  const put = (v, json) => {
    fs.mkdirSync(path.join(tmp, 'versions', v), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'versions', v, `${v}.json`), JSON.stringify(json));
  };
  put('1.21.1', { javaVersion: { component: 'java-runtime-delta', majorVersion: 21 } });
  put('1.8.9', { id: '1.8.9' });
  let n = J.offlineNeed(tmp, '1.21.1', { readFile: read });
  ok(n && n.major === 21, 'offline: saved 1.21.1 json says 21');
  n = J.offlineNeed(tmp, '1.8.9', { readFile: read });
  ok(n && n.major === 8 && n.component === 'jre-legacy', 'offline: saved 1.8.9 json (no javaVersion) is 8');
  n = J.offlineNeed(tmp, '1.12.2', { readFile: read });
  ok(n && n.major === 8, 'offline: unsaved 1.12.2 is 8');
  n = J.offlineNeed(tmp, '1.8.9-x', { readFile: read, forge: true });
  ok(n && n.major === 8, 'offline: a Forge line is 8');
  ok(J.offlineNeed(tmp, '1.20.4', { readFile: read }) === null, 'offline: unknown newer version = old behaviour');
  ok(J.offlineNeed(tmp, '26.3', { readFile: read }) === null, 'offline: 26.3 unknown = old behaviour');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// java8Candidates
const env = { APPDATA: 'C:\\U\\AppData\\Roaming', LOCALAPPDATA: 'C:\\U\\AppData\\Local', ProgramFiles: 'C:\\PF', JAVA_HOME: 'C:\\jh' };
const dirs = {
  'C:\\PF\\Eclipse Adoptium': ['jdk-8.0.504.1-hotspot', 'jdk-21.0.5.11-hotspot'],
  'C:\\PF\\Java': ['jre1.8.0_401', 'jdk-17'],
  'C:\\PF\\Zulu': ['zulu-8', 'zulu-21']
};
const cand = J.java8Candidates({ env, platform: 'win32', listDir: (d) => dirs[d] || [] });
ok(cand.some((p) => p.includes('.minecraft') && p.includes('jre-legacy')), 'candidates: Minecraft launcher jre-legacy');
ok(cand.some((p) => p.includes('Microsoft.4297127D64EC6_8wekyb3d8bbwe')), 'candidates: Store Minecraft launcher jre-legacy');
ok(cand.includes('C:\\PF\\Eclipse Adoptium\\jdk-8.0.504.1-hotspot\\bin\\javaw.exe'), 'candidates: Adoptium 8');
ok(cand.includes('C:\\PF\\Java\\jre1.8.0_401\\bin\\javaw.exe'), 'candidates: Oracle jre1.8');
ok(cand.includes('C:\\PF\\Zulu\\zulu-8\\bin\\javaw.exe'), 'candidates: Zulu 8');
ok(!cand.some((p) => /jdk-21|jdk-17|zulu-21/.test(p)), 'candidates: newer JDKs left out');
ok(cand.includes('C:\\jh\\bin\\javaw.exe'), 'candidates: JAVA_HOME');


// 1.3.31: a Java 8 whose certificates are older than Mojang's session server can't log in
// ("authentication servers are down for maintenance", no skins). The reported case: the
// Microsoft Store launcher's old jre-legacy (1.8.0_51, old list) was picked.
const STORE = 'C:/Users/x/AppData/Local/Packages/Microsoft.4297127D64EC6_8wekyb3d8bbwe/LocalCache/Local/runtime/jre-legacy/windows-x64/jre-legacy/bin/javaw.exe';
const OURS = 'C:/pp/runtime/jre-legacy/bin/javaw.exe';
let noted = [];
c = pc({ path: 0, files: [{ p: STORE, v: 8 }, { p: OURS, v: 8 }] });
r = J.pickInstalled({ need: N8, ...c, runtimeExe: null, candidates: [STORE], trusted: (x) => x !== STORE, untrusted: (x) => noted.push(x) });
ok(r === null, 'old Store jre-legacy is not used: our own is downloaded instead');
ok(noted.includes(STORE), 'passing over the old Java is noted');
r = J.pickInstalled({ need: N8, ...c, runtimeExe: OURS, candidates: [STORE], trusted: (x) => x !== STORE });
ok(r && r.path === OURS, 'our own up-to-date jre-legacy wins over the old Store one');
r = J.pickInstalled({ need: N8, ...c, runtimeExe: OURS, candidates: [], trusted: (x) => x !== OURS });
ok(r === null, 'our own copy with the old list is fetched again');
c = pc({ path: 8 });
ok(J.pickInstalled({ need: N8, ...c, candidates: [], trusted: (x) => x !== 'java' }) === null, 'an old Java 8 on the PATH is not used');
c = pc({ path: 0, settings: { 'C:/old8/bin/javaw.exe': 8 } });
ok(J.pickInstalled({ need: N8, customPath: 'C:/old8/bin/javaw.exe', ...c, candidates: [], trusted: () => false }) === null, 'an old Java 8 set in Settings is not used');
ok(J.pickInstalled({ need: N8, customPath: 'C:/old8/bin/javaw.exe', ...c, candidates: [] }).path === 'C:/old8/bin/javaw.exe', 'without the check nothing changes');
// trustsMojang on real certificate lists
ok(J.trustsMojang(null), 'no list found: not guessed away');
ok(!J.trustsMojang(Buffer.from('cacerts with DigiCert Global Root CA only')), 'a list without the root is too old');
const real = process.env.PP_CACERTS_DIR;
if (real) {
  ok(J.trustsMojang(fs.readFileSync(path.join(real, 'new-cacerts'))), "Mojang's current jre-legacy list (8u51-cacert462b08) can log in");
  ok(!J.trustsMojang(fs.readFileSync(path.join(real, 'old-like-cacerts'))), 'the same list without DigiCert Global Root G2 cannot');
}

// The message a player sees instead of a crash.
const msg = J.missingMessage('1.8.9', N8, 'no internet');
ok(/needs Java 8 and/.test(msg) && /Settings > Java/.test(msg) && /no internet/.test(msg), 'missing-Java message is plain');
ok(/Java 21 or newer/.test(J.missingMessage('1.21.1', N21)), 'message for newer versions says "or newer"');

// This computer: real Java 8 installs in the usual places are found.
function realMajor(p) {
  const res = spawnSync(p, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 15000 });
  const m = `${res.stderr || ''}${res.stdout || ''}`.match(/version "(\d+)(?:\.(\d+))?/);
  if (!m) return 0;
  return Number(m[1]) === 1 ? Number(m[2] || 0) : Number(m[1]);
}
if (process.platform === 'win32') {
  const real = J.java8Candidates({ listDir: (d) => { try { return fs.readdirSync(d); } catch { return []; } } })
    .filter((p) => fs.existsSync(p));
  const eights = real.filter((p) => realMajor(p) === 8);
  console.log(`this PC: ${real.length} Java guess(es) exist, ${eights.length} really Java 8`);
  if (real.length) ok(eights.length > 0, 'a Java 8 in the usual places is really Java 8');
  const found = J.pickInstalled({
    need: N8, majorOf: realMajor, runtimeExe: null,
    exists: (p) => fs.existsSync(p), candidates: real
  });
  console.log('this PC would run 1.8.9 on:', found ? `${found.path || 'PATH java'} (Java ${found.major}, ${found.from})` : 'a downloaded jre-legacy');
  ok(!found || found.major === 8, 'this PC: 1.8.9 never gets anything but 8');
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
