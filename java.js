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
 * The Java to use, if one already on this computer fits. In order: the one
 * set in Settings, the one on the PATH, our own downloaded runtime, then (for
 * Java 8 only) the usual install places. Returns { path, major, from } or
 * null when a download is needed. `skipped` gets a note for a Settings Java
 * that was passed over.
 */
function pickInstalled({ need, customPath, majorOf, runtimeExe, exists, candidates = [], skipped = () => {} }) {
  if (customPath) {
    const have = majorOf(customPath);
    if (fits(have, need.major)) return { path: customPath, major: have, from: 'settings' };
    skipped(have);
  }
  const system = majorOf('java');
  if (fits(system, need.major)) return { path: undefined, major: system, from: 'path' };
  if (runtimeExe && exists(runtimeExe)) return { path: runtimeExe, major: need.major, from: 'runtime' };
  if (need.major <= 8) {
    for (const c of candidates) {
      if (exists(c) && majorOf(c) === 8) return { path: c, major: 8, from: 'installed' };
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

module.exports = { fits, offlineNeed, java8Candidates, pickInstalled, missingMessage };
