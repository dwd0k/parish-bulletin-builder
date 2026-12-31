// oca.org scrapers. Each parseX takes page HTML and returns plain data, so the
// tests run on saved fixtures. fetchX wrappers add the network.
import { textOf, decodeEntities, limiter, ymd } from './util.mjs';

export const OCA = 'https://www.oca.org';
export const USER_AGENT = 'parish-bulletin-builder/2.0 (local parish tool; +https://github.com/tg-dd/parish-bulletin-builder)';

const ORDW = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth',
  'nineteenth', 'twentieth'];
const SMALL = new Set(['of', 'after', 'before', 'the', 'and', 'in', 'on', 'at', 'to', 'a', 'an', 'for', 'from', 'with', 'by']);

/* ---------------------------------------------------------------- helpers */

function abs(href) {
  if (!href) return '';
  return href.startsWith('http') ? href : OCA + href;
}
function first(re, s) {
  const m = re.exec(s);
  return m ? m[1] : '';
}
function ordSuffix(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th', 'st', 'nd', 'rd', 'th', 'th', 'th', 'th', 'th', 'th'][n % 10];
}
/** "FIRST" -> "1st"; "12th" stays. */
export function normOrdinal(w) {
  const i = ORDW.indexOf(String(w).toLowerCase());
  return i > 0 ? i + ordSuffix(i) : String(w).toLowerCase();
}

/** OCA writes positional titles in capitals: "12th SUNDAY AFTER PENTECOST". */
export function titleCase(s) {
  return String(s).toLowerCase().split(/(\s+|-)/).map((w, i) => {
    if (!w.trim() || w === '-') return w;
    if (i > 0 && SMALL.has(w)) return w;
    if (/^\d/.test(w)) return w;
    return w[0].toUpperCase() + w.slice(1);
  }).join('').replace(/\s*—\s*/g, ' - ');
}

/** "ANTIPASCHA. 2nd SUNDAY OF PASCHA" -> "2nd SUNDAY OF PASCHA" */
function sundayClause(title) {
  const parts = String(title).split(/\.\s+/);
  return parts.find(p => /\bSUNDAY\b/i.test(p)) || title;
}

/** Positional title -> house-style week description.
 *  "12th SUNDAY AFTER PENTECOST" -> "12th Week after Pentecost"
 *  "FIRST SUNDAY OF LENT"        -> "1st Week of Lent" */
export function weekDescFromTitle(title) {
  const m = sundayClause(title).match(/^\s*(\S+)\s+SUNDAY\s+(OF|AFTER|BEFORE)\s+(.+?)\.?\s*$/i);
  if (!m) return '';
  return `${normOrdinal(m[1])} Week ${m[2].toLowerCase()} ${titleCase(m[3])}`;
}

/** Positional title for the liturgy line: "12th Sunday after Pentecost". */
export function sundayTitle(title) {
  return titleCase(sundayClause(title).replace(/\.\s*$/, ''));
}

/* ------------------------------------------------- day index (lives list) */

/** https://www.oca.org/saints/lives/YYYY/MM/DD -> commemorations in page order. */
export function parseDayIndex(html) {
  const out = [];
  const re = /<article class="saint[^"]*">([\s\S]*?)<\/article>/g;
  let m;
  while ((m = re.exec(html))) {
    const a = m[1];
    const h2 = first(/<h2 class="name">([\s\S]*?)<\/h2>/, a);
    const life = /href="(\/saints\/lives\/\d{4}\/\d{2}\/\d{2}\/(\d+)-([^"]+))"/.exec(a);
    const trop = first(/href="(\/saints\/troparia\/[^"]+)"/, a);
    const id = life ? life[2] : first(/<!--\s*(\d+)\s*-->/, h2);
    if (!id) continue;
    out.push({
      id,
      name: textOf(h2),
      slug: life ? life[3] : '',
      lifeUrl: life ? abs(life[1]) : '',
      troparUrl: trop ? abs(trop) : '',
      iconXsm: first(/<img[^>]+src="([^"]+)"/, a),
      description: textOf(first(/<p class="description">([\s\S]*?)<\/p>/, a))
    });
  }
  return out;
}

/* ------------------------------------------------------- daily readings */

/** https://www.oca.org/readings/daily/YYYY/MM/DD -> readings, positional title, tone, bold feasts. */
export function parseDailyReadings(html) {
  // Some pages never close the <section>; bound it at the footer so the site menu's <ul> is not mistaken for it.
  const section = first(/<section>([\s\S]*?)<\/section>/, html)
    || first(/<section>([\s\S]*?)(?:<footer|$)/, html)
    || html;
  const readings = [];
  const ul = first(/<ul>([\s\S]*?)<\/ul>/, section);
  const lre = /<a href="(\/readings\/daily\/\d{4}\/\d{2}\/\d{2}\/(\d+))">([\s\S]*?)<\/a>/g;
  let m;
  while ((m = lre.exec(ul))) readings.push({ n: Number(m[2]), ref: textOf(m[3]), url: abs(m[1]) });

  const p = first(/<h3>[\s\S]*?<\/h3>\s*<p>([\s\S]*?)<\/p>/, section);
  const strongs = [];
  const sre = /<strong>([\s\S]*?)<\/strong>/g;
  while ((m = sre.exec(p))) strongs.push(textOf(m[1]).replace(/\.\s*$/, '').trim());

  let title = '', tone = 0;
  const feasts = [];
  strongs.forEach(s => {
    const t = /^Tone\s+(\d)\b/i.exec(s);
    if (t) { tone = Number(t[1]); return; }
    // Positional titles are the capitalised "SUNDAY"; "Sunday of Orthodoxy" is a feast name.
    if (!title && /\bSUNDAY\b/.test(s)) { title = s; return; }
    if (!s || /^\[.*\]$/.test(s)) return;
    feasts.push(s.replace(/^"(.*)"$/, '$1'));
  });
  return { title, tone, readings, feasts, commemText: textOf(p) };
}

/** One reading's own page -> the service it belongs to, which the day's list
 *  leaves out: "Vespers, 1st reading, Sunday Before", "7th Matins Gospel". */
export function parseReadingService(html) {
  return textOf(first(/<article>\s*<h2>[\s\S]*?<em>\s*\(([\s\S]*?)\)\s*<\/em>/, html)).replace(/\s+/g, ' ');
}

/* --------------------------------------------------- monthly lectionary */

/** https://www.oca.org/readings/monthly/YYYY/MM -> { day: [{refs, label}] } in page order. */
export function parseMonthlyLectionary(html) {
  const out = {};
  const re = /<tr>([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = re.exec(html))) {
    const row = m[1];
    const date = /<td class="date">\s*(\d+)\/(\d+)\s*<\/td>/.exec(row);
    if (!date) continue;
    const cells = [];
    const cre = /<td>([\s\S]*?)<\/td>/g;
    let c;
    while ((c = cre.exec(row))) cells.push(textOf(c[1]));
    const labelCell = cells.find(x => /^\(.*\)$/.test(x));
    const refs = cells.filter(x => x && x !== labelCell);
    if (!refs.length) continue;
    const day = Number(date[2]);
    (out[day] = out[day] || []).push({ refs, label: labelCell ? labelCell.slice(1, -1) : null });
  }
  return out;
}

const SERVICE_LABEL = /matins|vespers|hour|blessing|litiya|procession|royal|compline|presanctified/i;

/** The Epistle/Gospel for the Liturgy. On a Sunday the resurrectional pair is the
 *  last unlabeled row (the skill's "last pair" rule, made explicit by the label
 *  column). On a weekday feast the feast's own labeled pair wins. */
export function pickLiturgyPair(rows, { isSunday, hasFeast }) {
  if (!rows || !rows.length) return null;
  const unlabeled = rows.filter(r => !r.label);
  const feastRows = rows.filter(r => r.label && !SERVICE_LABEL.test(r.label));
  if (!isSunday && hasFeast && feastRows.length) return feastRows[feastRows.length - 1];
  if (unlabeled.length) return unlabeled[unlabeled.length - 1];
  if (feastRows.length) return feastRows[feastRows.length - 1];
  return rows[rows.length - 1];
}

/* ------------------------------------------------------------- life page */

export function parseLife(html) {
  const art = first(/<article>([\s\S]*?)<\/article>/, html) || '';
  const name = textOf(first(/<h1>([\s\S]*?)<\/h1>/, art));
  const iconLg = first(/<a[^>]+rel="featured-saint"[^>]+href="([^"]+)"/, art)
    || first(/href="(https:\/\/images\.oca\.org\/icons\/lg\/[^"]+)"/, art);
  const iconSm = first(/<figure[\s\S]*?<img[^>]+src="([^"]+)"/, art);
  let body = art;
  const figEnd = body.lastIndexOf('</figure>');
  if (figEnd >= 0) body = body.slice(figEnd + 9);
  else {
    const hdrEnd = body.indexOf('</header>');
    if (hdrEnd >= 0) body = body.slice(hdrEnd + 9);
  }
  const paras = body.split(/<p[^>]*>/i)
    .map(textOf)
    .filter(t => t && !/^Troparion\s*&\s*Kontakion$/i.test(t));
  return { name, iconLg, iconSm, paras };
}

/* --------------------------------------------------------- troparia page */

/** -> [{kind, tone, podoben, text}], text keeps OCA's " / " line markers. */
export function parseTroparia(html) {
  const out = [];
  const re = /<article>\s*<h2>([\s\S]*?)<\/h2>([\s\S]*?)<\/article>/g;
  let m;
  while ((m = re.exec(html))) {
    const head = textOf(m[1]);
    const hm = /^(.*?)\s*[—–-]+\s*Tone\s+(\d+)/i.exec(head);
    const kind = (hm ? hm[1] : head).trim();
    const tone = hm ? Number(hm[2]) : 0;
    let body = m[2];
    let podoben = '';
    const em = /<em>([\s\S]*?)<\/em>/.exec(body);
    if (em && /podoben/i.test(em[1])) {
      podoben = textOf(em[1]).replace(/^\(\s*/, '').replace(/\s*\)$/, '').replace(/^Podoben:\s*/i, '');
      body = body.replace(em[0], '');
    }
    const text = textOf(body).replace(/\s*\/\s*/g, ' / ').trim();
    if (text) out.push({ kind, tone, podoben, text });
  }
  return out;
}

/* ---------------------------------------------------------------- network */

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** oca.org answers bursts with 429 and no Retry-After. Measured on 2026-10-13:
 *  one request at a time, a quarter second apart, is never refused. */
export function createOcaClient({ concurrency = 1, spacingMs = 250, backoffMs = [3000, 8000, 15000, 30000],
  timeoutMs = 15000, fetchImpl = fetch } = {}) {
  const limit = limiter(concurrency);
  let lastStart = 0;
  async function fetchText(url) {
    return limit(async () => {
      let lastErr;
      for (let attempt = 0; attempt <= backoffMs.length; attempt++) {
        const wait = lastStart + spacingMs - Date.now();
        if (wait > 0) await sleep(wait);
        lastStart = Date.now();
        try {
          const r = await fetchImpl(url, {
            headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html' },
            redirect: 'follow',
            signal: AbortSignal.timeout(timeoutMs)
          });
          if (r.status === 404) { const e = new Error('404 ' + url); e.status = 404; throw e; }
          if (!r.ok) { const e = new Error(`${r.status} ${url}`); e.status = r.status; throw e; }
          return await r.text();
        } catch (err) {
          lastErr = err;
          if (err.status === 404) break;
          if (attempt < backoffMs.length) await sleep(err.status === 429 ? backoffMs[attempt] : 1000);
        }
      }
      throw lastErr;
    });
  }
  const datePath = iso => { const { y, m, d } = ymd(iso); return `${y}/${m}/${d}`; };
  return {
    fetchText,
    dayIndex: async iso => parseDayIndex(await fetchText(`${OCA}/saints/lives/${datePath(iso)}`)),
    daily: async iso => parseDailyReadings(await fetchText(`${OCA}/readings/daily/${datePath(iso)}`)),
    readingService: async url => parseReadingService(await fetchText(url)),
    lectionary: async (y, m) => parseMonthlyLectionary(await fetchText(`${OCA}/readings/monthly/${y}/${String(m).padStart(2, '0')}`)),
    life: async url => parseLife(await fetchText(url)),
    troparia: async url => parseTroparia(await fetchText(url))
  };
}

export { decodeEntities };
