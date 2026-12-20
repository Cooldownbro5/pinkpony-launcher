/* Pink Pony launcher - what is taken out of a report before anybody sees it (1.3.26).
 *
 * The SAME rules, in the same order, as the client's core/Redact.java. Both
 * are checked against one list of examples (redact-cases.json), so a log
 * cleaned by the launcher and one cleaned by the game come out alike. The
 * problem-report function cleans everything once more on the server.
 *
 * Taken out:
 *   - things we know the value of: the access code, the hardware id, the
 *     Minecraft session token
 *   - the Windows user name and computer name, and any folder under
 *     C:\Users\<name> (or /home/<name>, /Users/<name>)
 *   - e-mail addresses
 *   - tokens: JWTs (eyJ...), "Bearer ...", Discord webhook links, and the
 *     value after accessToken / token / session / password and the like
 *   - IP addresses, except 127.0.0.1 and 0.0.0.0, which say nothing. A
 *     four-part version number (2.9.4.0) looks just like one and is hidden
 *     too: losing a version number is the safe mistake.
 *   - MAC addresses (aa:bb:cc:dd:ee:ff), as IPv6 ones
 *
 * Left in on purpose: Minecraft names (staff need to know who), server
 * names like java.minecadia.com (staff need to know where), clock times, and
 * version numbers such as 11.15.1.2318 that can't be an IP address.
 */
'use strict';

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4 = new RegExp(`(?<![\\w.])(${OCTET}\\.${OCTET}\\.${OCTET}\\.${OCTET})(?![\\w]|\\.\\d)`, 'g');
// Groups of up to four hex digits with at least two colons; which of those are addresses is decided below.
const IPV6 = /(?<![\w:.])[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7}(?![\w:])/g;
// Bounded on purpose: unbounded, a long line of letters took minutes (every start tried to the end).
const EMAIL = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,8}\.[A-Za-z]{2,24}/g;
const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g;
const BEARER = /\b(Bearer)\s+[A-Za-z0-9._~+\/=-]{8,}/gi;
const WEBHOOK = /https?:\/\/(?:canary\.|ptb\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>]+/gi;
const SESSION = /\btoken:[^\s:]{8,}:[0-9a-fA-F-]{32,36}/g;
// The value after a name that marks a secret, in key=value, "key": "value" and --key value forms.
const KEYED = /((?:--)?\b(?:access_?token|client_?token|refresh_?token|auth_?token|session_?id|session|token|password|passwd|authorization|api_?key|xuid|client_?id)\b["']?(?:\s*[:=]\s*|\s+)["']?)(?!<hidden>)([^\s"',;&}\])]{8,})/gi;
const USERDIR = /((?:^|[\s"'=:(\[,;]|[A-Za-z]:)(?:\\{1,2}|\/)(?:Users|home|Documents and Settings)(?:\\{1,2}|\/))([^\\/:*?"<>|\r\n]+)/gi;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Replaces a word only where it stands on its own: not part of a longer name. */
function word(text, value, put) {
  if (!value || value.length < 3) return text;
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${escapeRe(value)}(?![A-Za-z0-9])`, 'gi'), put);
}

/**
 * ctx: { user, pc, secrets: [values] }. Returns the cleaned text.
 */
function redact(text, ctx = {}) {
  let s = String(text ?? '');
  for (const v of ctx.secrets || []) {
    if (typeof v === 'string' && v.trim().length >= 4) s = s.split(v.trim()).join('<hidden>');
  }
  s = s.replace(WEBHOOK, '<hidden>');
  s = s.replace(USERDIR, '$1<user>');
  s = word(s, ctx.user, '<user>');
  s = word(s, ctx.pc, '<pc>');
  s = s.replace(EMAIL, '<email>');
  s = s.replace(JWT, '<hidden>');
  s = s.replace(SESSION, 'token:<hidden>');
  s = s.replace(BEARER, '$1 <hidden>');
  s = s.replace(KEYED, '$1<hidden>');
  s = s.replace(IPV4, (m) => (m === '127.0.0.1' || m === '0.0.0.0' ? m : '<ip>'));
  s = s.replace(IPV6, (m) => {
    const groups = m.split(':').filter(Boolean).length;
    return (/[a-f]/i.test(m) || m.includes('::')) && (groups >= 3 || m.includes('::')) && m !== '::1' ? '<ip>' : m;
  });
  return s;
}

/**
 * Keeps the start (what started, versions) and as much of the end (where it
 * broke) as fits, with a line saying how much was cut in between.
 */
function trim(text, maxBytes, head = 60) {
  const s = String(text ?? '');
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  const lines = s.split('\n');
  const top = lines.slice(0, head);
  let used = Buffer.byteLength(top.join('\n'), 'utf8') + 64;
  const tail = [];
  for (let i = lines.length - 1; i >= head; i--) {
    const b = Buffer.byteLength(lines[i], 'utf8') + 1;
    if (used + b > maxBytes) break;
    used += b;
    tail.unshift(lines[i]);
  }
  const cut = lines.length - top.length - tail.length;
  return [...top, `[... ${cut} lines cut ...]`, ...tail].join('\n');
}

/** Pink Pony's mod settings with anything typed taken out: only on/off, numbers and keys stay. */
function modSettings(json) {
  let j;
  try { j = JSON.parse(json); } catch { return ''; }
  const mods = Array.isArray(j?.modules) ? j.modules : [];
  const out = mods.map((m) => {
    const set = {};
    for (const [k, v] of Object.entries(m?.settings || {})) {
      set[k] = typeof v === 'string' ? (v ? `(text, ${v.length} characters)` : '') : v;
    }
    return { id: String(m?.id ?? ''), on: !!m?.enabled, key: m?.key ?? -1, settings: set };
  });
  return JSON.stringify({ format: j?.format ?? 0, modules: out }, null, 1);
}

module.exports = { redact, trim, modSettings };
