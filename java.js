/*
 * WHICH JAVA A MINECRAFT VERSION MAY RUN ON (1.3.28).
 *
 * Up to 1.3.27 the rule was "the version's Java or newer". That is right for
 * 1.21.1 and 26.x, and wrong for 1.8.9: Forge 1.8.9 starts through
 * LaunchWrapper, whose first line casts the system class loader to
 * URLClassLoader. From Java 9 on it is not one, so on any newer Java the game
 * dies at once with
 *
 *   ClassCastException: ... AppClassLoader cannot be cast to ... URLClassLoader
 *     at net.minecraft.launchwrapper.Launch.<init>(Launch.java:34)
 *
 * A player with Java 21 on the PATH (or picked in Settings) got exactly that,
 * because 21 >= 8. Versions whose Java is 8 now need EXACTLY 8, like Mojang's
 * own launcher, which always runs them on its bundled jre-legacy.
 *
 * Kept out of main.js so the rules can be tested without Electron.
 */
const path = require('path');

/** Can a Java of major version `have` run a version that wants `need`? */
function fits(have, need) {
  if (!have) return false;
  return need <= 8 ? have === 8 : have >= need;
}

/*
 * What a version needs when Mojang cannot be asked (offline). The version's
 * own json, if minecraft-launcher-core saved it before, says it exactly.
 * Otherwise anything 1.16 or older (and every Forge line) is Java 8. null =
 * unknown: keep the old behaviour for newer versions.
 */
function offlineNeed(root, mcVersion, { readFile, forge } = {}) {
  try {
    const raw = readFile(path.join(root, 'versions', mcVersion, `${mcVersion}.json`));
    const j = JSON.parse(raw);
    if (j?.javaVersion?.majorVersion) {
      return { component: j.javaVersion.component || 'jre-legacy', major: Number(j.javaVersion.majorVersion) };
    }
    return { component: 'jre-legacy', major: 8 };   // old jsons have no javaVersion: they are 8
  } catch { /* not downloaded yet */ }
  const m = /^1\.(\d+)(?:\.|$)/.exec(String(mcVersion));
  if (forge || (m && Number(m[1]) <= 16)) return { component: 'jre-legacy', major: 8 };
  return null;
}

/*
 * Places a Java 8 is often already installed on Windows: the official
 * Minecraft launcher's own jre-legacy (both the old and the Store install),
 * JAVA_HOME, and the usual vendors under Program Files. Every one is only a
 * guess until `java -version` says 8.
 */
function java8Candidates({ env = process.env, listDir = () => [], platform = process.platform } = {}) {
  if (platform !== 'win32') return env.JAVA_HOME ? [path.join(env.JAVA_HOME, 'bin', 'java')] : [];
  const out = [];
  const add = (p) => { if (p && !out.includes(p)) out.push(p); };
  const legacy = path.join('runtime', 'jre-legacy', 'windows-x64', 'jre-legacy', 'bin', 'javaw.exe');
  if (env.APPDATA) add(path.join(env.APPDATA, '.minecraft', legacy));
  if (env.LOCALAPPDATA) {
    add(path.join(env.LOCALAPPDATA, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', legacy));
  }
  if (env.JAVA_HOME) add(path.join(env.JAVA_HOME, 'bin', 'javaw.exe'));
  const vendors = ['Eclipse Adoptium', 'AdoptOpenJDK', 'Java', 'Zulu', 'Amazon Corretto', 'Microsoft', 'BellSoft', 'Semeru'];
  for (const base of [env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (!base) continue;
    for (const v of vendors) {
      const dir = path.join(base, v);
      for (const name of listDir(dir)) {
        // jdk-8.0.4..., jdk1.8.0_401, jre1.8.0_401, zulu8..., jdk8u...
        if (!/(^|[^0-9])(1\.8|8u|8\.0|zulu-?8|jdk-?8|jre-?8)/i.test(name)) continue;
        add(path.join(dir, name, 'bin', 'javaw.exe'));
        add(path.join(dir, name, 'jre', 'bin', 'javaw.exe'));
      }
    }
  }
  return out;
}

/*
 * CAN THIS JAVA LOG IN? (1.3.31)
 *
 * Mojang's session server (joining servers, skins) now sends a certificate
 * chain that ends at "DigiCert Global Root G2". A Java 8 whose list of trusted
 * roots is older than that cannot open the connection at all, and Minecraft
 * 1.8.9 shows that as "Failed to login: The authentication servers are
 * currently down for maintenance", on every server, with no skins. Mojang's
 * own jre-legacy is still 8u51; they fixed it by shipping it with a newer list
 * (8u51-cacert462b08, October 2025). A copy the official launcher downloaded
 * before that - the Microsoft Store one too - still has the old list, and it
 * says "1.8.0_51" just the same. So a Java is only used if its list has that
 * root: the cacerts file keeps each certificate as-is, and the root's name is
 * in it as plain text.
 */
const MOJANG_ROOT = 'DigiCert Global Root G2';
function trustsMojang(cacertsBytes) {
  if (!cacertsBytes) return true;            // no list found where expected: don't guess it away
  return Buffer.from(cacertsBytes).includes(MOJANG_ROOT, 0, 'latin1');
}

/*
 * The Java to use, if one already on this computer fits. In order: the one
 * set in Settings, the one on the PATH, our own downloaded runtime, then (for
 * Java 8 only) the usual install places. Returns { path, major, from } or
 * null when a download is needed. `skipped` gets a note for a Settings Java
 * that was passed over.
 */
function pickInstalled({ need, customPath, majorOf, runtimeExe, exists, candidates = [], skipped = () => {},
  trusted = () => true, untrusted = () => {} }) {
  // A Java that fits but can't reach Mojang's session server is passed over too (see trustsMojang).
  const ok = (p) => { if (trusted(p)) return true; untrusted(p); return false; };
  if (customPath) {
    const have = majorOf(customPath);
    if (fits(have, need.major)) { if (ok(customPath)) return { path: customPath, major: have, from: 'settings' }; }
    else skipped(have);
  }
  const system = majorOf('java');
  if (fits(system, need.major) && ok('java')) return { path: undefined, major: system, from: 'path' };
  // Our own copy from before Mojang's newer list: null, so it is fetched again (only changed files).
  if (runtimeExe && exists(runtimeExe) && ok(runtimeExe)) return { path: runtimeExe, major: need.major, from: 'runtime' };
  if (need.major <= 8) {
    for (const c of candidates) {
      if (exists(c) && majorOf(c) === 8 && ok(c)) return { path: c, major: 8, from: 'installed' };
    }
  }
  return null;
}

/* What to say when no Java that fits can be found or fetched. */
function missingMessage(mcVersion, need, why) {
  const exact = need.major <= 8 ? `Java ${need.major}` : `Java ${need.major} or newer`;
  return `Minecraft ${mcVersion} needs ${exact} and the launcher couldn't get it`
    + (why ? ` (${why})` : '') + '. Check your internet and press Play again, or install '
    + `${exact} (64-bit) and choose its javaw.exe in Settings > Java.`;
}

/*
 * A CURRENT JAVA 8 FOR 1.8.9 (1.3.34).
 *
 * Mojang's jre-legacy is Java 8u51 from 2015. Players on it had the game die
 * inside Java's own memory cleanup (hs_err files, jvm.dll, VMThread), and its
 * old network code has caused trouble as well. So on 64-bit Windows 1.8.9 now
 * runs on this one build of Eclipse Temurin, downloaded once into
 * <root>/runtime/java-8u514/. A Java 8 picked in Settings still wins, and if
 * the download fails the launcher does what it did up to 1.3.33.
 *
 * One exact file with its sha256, not "the newest": what runs is what was
 * tested. For a newer one change these five lines and run npm run test:java.
 */
const JAVA8 = {
  name: '8u514',
  component: 'java-8u514',
  url: 'https://github.com/adoptium/temurin8-binaries/releases/download/jdk8u514-b01/OpenJDK8U-jre_x64_windows_hotspot_8u514b01.zip',
  sha256: '24c1162da5716dc261a57544a9a97ab302f5b3bd425ebea68769a39a29af3efe',
  folder: 'jdk8u514-b01-jre/'
};

/** Is there a Java 8 of our own for this version on this computer? */
function hasOwn8(need, platform = process.platform, arch = process.arch) {
  return !!need && need.major === 8 && platform === 'win32' && arch === 'x64';
}

/*
 * Unpacks a zip into dir, leaving out its top folder. A file already there is
 * written over. Everything has to land inside dir, and every size has to match.
 */
async function unzipInto(buf, dir, folder, progress = () => {}) {
  const fs = require('fs'), zlib = require('zlib');
  let end = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('the Java download is not a zip');
  const count = buf.readUInt16LE(end + 10), base = path.resolve(dir) + path.sep;
  let p = buf.readUInt32LE(end + 16), files = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('the Java download is damaged');
    const method = buf.readUInt16LE(p + 10), packed = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (!name.startsWith(folder) || name.endsWith('/')) continue;
    const to = path.resolve(dir, name.slice(folder.length));
    if (!to.startsWith(base)) throw new Error('the Java download has a file outside its folder');
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const raw = buf.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error('the Java download is packed in an unknown way');
    const data = method === 8 ? zlib.inflateRawSync(raw) : raw;
    if (data.length !== size) throw new Error(`the Java download is damaged (${name})`);
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    await fs.promises.writeFile(to, data);
    progress(++files, count);
  }
  if (!files) throw new Error('the Java download is empty');
  return files;
}

/**
 * How much memory the game starts with, in MB (1.3.35). From 1 GB, Java 8 filled it up with the first world and
 * stopped the game for a full cleanup, so: half of what the slider allows, at most 3 GB. Newer Javas keep 1 GB.
 */
function startMemory(max, major) {
  const most = Number(max) || 0;
  return major === 8 ? Math.max(1024, Math.min(3072, Math.floor(most / 2))) : 1024;
}

module.exports = { startMemory, JAVA8, hasOwn8, unzipInto, fits, offlineNeed, java8Candidates, pickInstalled, missingMessage, trustsMojang, MOJANG_ROOT };
