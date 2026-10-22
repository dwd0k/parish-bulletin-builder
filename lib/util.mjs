// Shared helpers: ISO date math, JSON files on disk, HTML text extraction.
import { promises as fs } from 'node:fs';
import path from 'node:path';

/* ---------- dates: always 'YYYY-MM-DD' strings, computed in UTC ---------- */

export const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isIso(s) {
  return typeof s === 'string' && ISO_RE.test(s);
}
function toUtc(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function fromUtc(dt) {
  return dt.toISOString().slice(0, 10);
}
export function addDays(iso, n) {
  const dt = toUtc(iso);
  dt.setUTCDate(dt.getUTCDate() + n);
  return fromUtc(dt);
}
export function dow(iso) {
  return toUtc(iso).getUTCDay();
}
export function daysBetween(a, b) {
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}
export function todayIso() {
  const now = new Date();
  return fromUtc(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}
export function eachDay(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export function ymd(iso) {
  const [y, m, d] = iso.split('-');
  return { y, m, d };
}

/* ---------- JSON on disk ---------- */

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

/** Write via a temp file and rename, so a crash never leaves half a file. */
export async function writeJson(file, value) {
  await writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n');
}
export async function writeFileAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

/* ---------- HTML to text ---------- */

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  laquo: '«', raquo: '»', middot: '·', bull: '•',
  aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ',
  oslash: 'ø', Oslash: 'Ø', szlig: 'ß', eth: 'ð', thorn: 'þ',
  copy: '©', reg: '®', deg: '°', frac12: '½', times: '×'
};
// &eacute; &Uuml; &ccedil; ... built from combining marks rather than listed by hand.
const MARKS = { acute: '́', grave: '̀', circ: '̂', uml: '̈',
  tilde: '̃', ring: '̊', cedil: '̧', caron: '̌' };

function named(name) {
  if (name in NAMED) return NAMED[name];
  const m = name.match(/^([a-zA-Z])(acute|grave|circ|uml|tilde|ring|cedil|caron)$/);
  if (m) return (m[1] + MARKS[m[2]]).normalize('NFC');
  return null;
}

export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body) => {
    if (body[0] === '#') {
      const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : all;
    }
    const v = named(body);
    return v == null ? all : v;
  });
}

/** Tags out, entities decoded, whitespace collapsed. */
export function textOf(html) {
  return decodeEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Simple concurrency limiter: at most `n` calls of `fn` in flight. */
export function limiter(n) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); });
  };
  return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}
