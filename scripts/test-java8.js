/*
 * npm run test:java8 - the Java 8 that 1.8.9 runs on (1.3.34), with the real
 * code out of main.js: a true download, then everything that can go wrong with
 * one. Uses a temp folder; needs internet. Give it the zip's path to save the
 * second download.
 */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawnSync } = require('child_process');
const J = require('../java.js');
const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
/** A top-level function of main.js, by name. */
function part(name) {
  const m = new RegExp(`^(async )?function ${name}\\(`, 'm').exec(src);
  if (!m) throw new Error('main.js has no ' + name);
  return src.slice(m.index, src.indexOf('\n}\n', m.index) + 2);
}
const events = [], says = [];
let oldWay = 0;
const need8 = { component: 'jre-legacy', major: 8 };
let mojangDown = false;
function build(java8, platform = 'win32') {
  const rules = { ...J, JAVA8: java8, hasOwn8: (n) => J.hasOwn8(n, platform, 'x64') };
  return new Function('require', 'fs', 'path', 'javaRules', 'versionJavaNeed', 'downloadJava', 'addEvent', 'say', 'isForgeLine', `
    let gettingJava8 = null;
    ${['javaMajor', 'javaCacerts', 'ownJava8', 'fetchWhole', 'ensureJava'].map(part).join('\n')}
    return { ensureJava, javaMajor, javaCacerts };`)(require, fs, path, rules,
    async (v) => { if (mojangDown) throw new Error('offline'); return v === '1.8.9' ? need8 : { component: 'java-runtime-delta', major: 21 }; },
    async (need) => { oldWay++; return { path: 'MOJANG', major: need.major }; },
    (kind, text, detail) => events.push(`${text} | ${detail}`), (p, t) => says.push(t), (v) => v === '1.8.9');
}
let pass = 0, fail = 0;
const ok = (c, what) => { if (c) pass++; else fail++; console.log((c ? 'ok   ' : 'FAIL ') + what); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-java8-'));
const root = (n) => path.join(tmp, n);
const own = (r) => path.join(r, 'runtime', J.JAVA8.component, 'bin', 'javaw.exe');

(async () => {
  let L = build(J.JAVA8);
  let r = await L.ensureJava(root('a'), '1.8.9', '');
  ok(r.path === own(root('a')) && r.major === 8 && r.name === '8u514', `downloaded and used: ${r.path}`);
  const v = spawnSync(r.path.replace('javaw', 'java'), ['-version'], { encoding: 'utf8' }).stderr;
  ok(/1\.8\.0_514/.test(v) && /64-Bit/.test(v), 'it is 8u514, 64-bit');
  ok(J.trustsMojang(L.javaCacerts(r.path)) && L.javaCacerts(r.path), "it trusts Mojang's session server");
  ok(says.some((s) => /\d+%/.test(s)) && says.some((s) => /Unpacking/.test(s)), 'progress is shown');
  let t = Date.now(); says.length = 0;
  r = await L.ensureJava(root('a'), '1.8.9', '');
  ok(r.path === own(root('a')) && Date.now() - t < 200 && !says.length, `next time at once (${Date.now() - t} ms)`);
  mojangDown = true;
  r = await L.ensureJava(root('a'), '1.8.9', '');
  ok(r.path === own(root('a')), 'also when Mojang cannot be reached');
  mojangDown = false;

  const mine = path.join(tmp, 'a', 'runtime', J.JAVA8.component, 'bin', 'java.exe');
  r = await L.ensureJava(root('b'), '1.8.9', mine);
  ok(r.path === mine && r.from === 'settings' && !fs.existsSync(root('b')), 'a Java 8 from Settings goes first, nothing downloaded');
  r = await L.ensureJava(root('a'), '1.21.1', '');
  ok(r.path !== own(root('a')), '1.21.1 never gets it: ' + (r.path || 'java on the PATH') + ' ' + r.major);

  // From here a server of our own, so it can go wrong on purpose.
  const zip = process.argv[2] ? fs.readFileSync(process.argv[2]) : Buffer.from(await (await fetch(J.JAVA8.url)).arrayBuffer());
  let hits = 0;
  const srv = http.createServer((q, a) => {
    hits++;
    if (q.url === '/good') { a.writeHead(200, { 'content-length': zip.length }); return a.end(zip); }
    if (q.url === '/bad') { const z = Buffer.from(zip); z[5000000] ^= 1; a.writeHead(200, { 'content-length': z.length }); return a.end(z); }
    if (q.url === '/cut') { a.writeHead(200, { 'content-length': zip.length }); a.write(zip.subarray(0, 9000000)); return setTimeout(() => a.destroy(), 300); }
    if (q.url === '/stall') { a.writeHead(200, { 'content-length': zip.length }); return a.write(zip.subarray(0, 100000)); }
    a.writeHead(404); a.end();
  });
  await new Promise((d) => srv.listen(0, '127.0.0.1', d));
  const at = (u) => ({ ...J.JAVA8, url: `http://127.0.0.1:${srv.address().port}${u}` });

  L = build(at('/good')); hits = 0;
  const two = await Promise.all([L.ensureJava(root('c'), '1.8.9', ''), L.ensureJava(root('c'), '1.8.9', '')]);
  ok(two.every((x) => x.path === own(root('c'))) && hits === 1, 'two games at once: one download');
  fs.rmSync(path.join(root('c'), 'runtime', J.JAVA8.component, '.pinkpony-complete')); hits = 0;
  r = await L.ensureJava(root('c'), '1.8.9', '');
  ok(r.path === own(root('c')) && hits === 1, 'one that was cut off halfway is fetched again');
  events.length = 0;
  r = await L.ensureJava(root('c'), '1.8.9', 'C:/nothing/javaw.exe');
  ok(r.path === own(root('c')) && /Skipped the Java set/.test(events[0]), 'a Settings Java that does not fit is passed over, and noted');

  for (const u of ['/bad', '/cut', '/none', '/stall']) {
    events.length = 0; t = Date.now();
    r = await build(at(u)).ensureJava(root('d' + u.slice(1)), '1.8.9', '');
    const dir = path.join(root('d' + u.slice(1)), 'runtime', J.JAVA8.component);
    ok(r && r.major === 8 && r.from !== 'own' && !fs.existsSync(dir) && /Could not get Java 8u514/.test(events[0]),
      `${u}: the old way instead (${r.path || 'PATH'}, ${Math.round((Date.now() - t) / 1000)} s) - ${events[0]}`);
  }
  hits = 0;
  r = await build(at('/good'), 'darwin').ensureJava(root('e'), '1.8.9', '');
  ok(hits === 0 && r.from !== 'own', 'other computers: as before');

  let out = '';
  const evil = Buffer.from(zip), name = Buffer.from('jdk8u514-b01-jre/ASSEMBLY_EXCEPTION'), to = Buffer.from('jdk8u514-b01-jre/../../XY_EXCEPTION');
  for (let i = evil.indexOf(name); i >= 0; i = evil.indexOf(name, i + 1)) to.copy(evil, i);
  try { await J.unzipInto(evil, root('g/h'), J.JAVA8.folder); out = 'no error'; } catch (e) { out = e.message; }
  ok(to.length === name.length && /outside/.test(out) && !fs.existsSync(path.join(tmp, 'XY_EXCEPTION')), 'a zip that points outside is refused');

  srv.closeAllConnections(); srv.close();
  console.log(`${pass} passed, ${fail} failed`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
