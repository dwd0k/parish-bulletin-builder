// The OCA calendar cache: one JSON file per day under data/calendar, rebuilt on
// demand by the Refresh button. Saints (Lives + hymns) are cached by OCA ID.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { addDays, dow, eachDay, isIso, readJson, writeJson } from './util.mjs';
import { OCA, pickLiturgyPair, sundayTitle, titleCase, weekDescFromTitle } from './oca.mjs';
import { HttpError } from './store.mjs';

/** Share of the significant words in `a` that also appear in `b`, 0..1. */
export function nameOverlap(a, b) {
  const words = s => new Set(String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 3));
  const want = words(a), have = words(b);
  if (!want.size) return 0;
  let hit = 0;
  want.forEach(w => { if (have.has(w)) hit++; });
  return hit / want.size;
}

export function feastMatcher(config) {
  const pats = (config.feastPatterns || []).map(p => new RegExp(p, 'i'));
  const excl = config.feastExclude ? new RegExp(config.feastExclude, 'i') : null;
  return name => !!name && pats.some(p => p.test(name)) && !(excl && excl.test(name));
}

/** Combine the two OCA pages for one day into the cached record. */
export function composeDay(date, { index, daily, lectRows }, isGreatFeast) {
  const isSunday = dow(date) === 0;
  const feasts = daily.feasts || [];
  // Bold feasts first (that is how OCA ranks them), then any patronal or great
  // feast that only appears in the commemoration list.
  const greatFeasts = feasts.filter(isGreatFeast);
  for (const name of index.map(c => c.name).filter(isGreatFeast)) {
    if (!greatFeasts.some(g => nameOverlap(g, name) >= 0.5)) greatFeasts.push(name);
  }
  // Saturday evening's services, which OCA lists on the Sunday. Null means OCA has
  // none; absent means the labels were never fetched.
  const readings = daily.readings || [];
  const service = re => {
    const refs = readings.filter(r => re.test(r.service)).map(r => r.ref);
    return refs.length ? { text: refs.join('; ') } : null;
  };
  const evening = isSunday && readings.length && readings.every(r => r.service !== undefined)
    ? { vespers: service(/^Vespers/i), matins: service(/Matins Gospel/i) } : {};
  const pair = pickLiturgyPair(lectRows, { isSunday, hasFeast: greatFeasts.length > 0 });
  return {
    date,
    dow: dow(date),
    title: daily.title || '',
    sundayTitle: daily.title ? sundayTitle(daily.title) : '',
    tone: daily.tone || 0,
    feasts,
    greatFeasts,
    commems: index,
    readings,
    ...evening,
    lectionary: lectRows || [],
    liturgy: pair ? { text: pair.refs.join('; '), label: pair.label } : null,
    readingsUrl: `${OCA}/readings/daily/${date.replace(/-/g, '/')}`,
    weekDesc: '',
    fetchedAt: new Date().toISOString()
  };
}

/** Week descriptions run Sunday to Saturday from each Sunday's positional title.
 *  A Sunday with no positional title (Pascha, Palm Sunday) is named by its feast. */
export function carryWeekDesc(days, startDesc) {
  let cur = startDesc || '';
  for (const d of days) {
    if (d.dow === 0) {
      cur = weekDescFromTitle(d.title) || (d.feasts[0] ? titleCase(d.feasts[0]) : cur);
    }
    d.weekDesc = cur;
  }
  return days;
}

export function createCalendar({ dataDir, oca, config }) {
  const calDir = path.join(dataDir, 'calendar');
  const saintDir = path.join(dataDir, 'saints');
  const isGreatFeast = feastMatcher(config);
  const ovDir = path.join(dataDir, 'overrides');
  const dayFile = iso => path.join(calDir, `${iso}.json`);

  /** One day as the app shows it, or {cached:false} when OCA has not been fetched. */
  async function getDay(iso) {
    if (!isIso(iso)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const rec = await readJson(dayFile(iso), null);
    if (!rec) return { date: iso, dow: dow(iso), cached: false };
    return { cached: true, ...present(rec, await readJson(path.join(ovDir, `${iso}.json`), null), isGreatFeast) };
  }

  async function getRange(from, to) {
    if (!isIso(from) || !isIso(to) || to < from) throw new HttpError(400, 'from/to must be YYYY-MM-DD');
    if (eachDay(from, to).length > 400) throw new HttpError(400, 'range too large');
    const out = [];
    for (const d of eachDay(from, to)) out.push(await getDay(d));
    return out;
  }

  /* ---- per-day edits made on the calendar; they survive a refresh ---- */

  const overrideFile = iso => path.join(ovDir, `${iso}.json`);

  /** Save the calendar's edits for one day. `feasts` and `commems` each replace
   *  what was there; null clears that part back to OCA's. */
  async function setOverrides(iso, body) {
    if (!isIso(iso)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const cur = await readJson(overrideFile(iso), {});
    if ('feasts' in body) {
      if (body.feasts === null) delete cur.feasts;
      else if (Array.isArray(body.feasts)) cur.feasts = body.feasts.map(f => String(f).trim()).filter(Boolean);
      else throw new HttpError(400, 'feasts must be a list or null');
    }
    if ('commems' in body) {
      if (body.commems === null) delete cur.commems;
      else if (Array.isArray(body.commems)) {
        cur.commems = body.commems
          .filter(c => c && /^\d+$/.test(String(c.id)))
          .map(c => ({ id: String(c.id), name: String(c.name ?? '').trim(), selected: !!c.selected }));
      } else throw new HttpError(400, 'commems must be a list or null');
    }
    if (!cur.feasts && !cur.commems) await fs.rm(overrideFile(iso), { force: true });
    else await writeJson(overrideFile(iso), cur);
    return getDay(iso);
  }


  /** Fetch every day in [from, to] from oca.org and rewrite the cache.
   *  Starts at the preceding Sunday so week descriptions carry correctly. */
  async function refresh(from, to, onProgress = () => {}) {
    if (!isIso(from) || !isIso(to) || to < from) throw new HttpError(400, 'from/to must be YYYY-MM-DD');
    const start = addDays(from, -dow(from));
    const days = eachDay(start, to);
    if (days.length > 120) throw new HttpError(400, 'refresh at most 120 days at a time');
    const months = [...new Set(days.map(d => d.slice(0, 7)))];
    const total = days.length + months.length;
    let done = 0;
    const tick = (what, error) => onProgress({ done: ++done, total, what, error: error ? String(error.message || error) : null });

    const lect = {};
    await Promise.all(months.map(async ym => {
      const [y, m] = ym.split('-').map(Number);
      try { lect[ym] = await oca.lectionary(y, m); tick(ym); }
      catch (err) { lect[ym] = {}; tick(ym, err); }
    }));

    const fetched = await Promise.all(days.map(async date => {
      try {
        const [index, daily] = await Promise.all([oca.dayIndex(date), oca.daily(date)]);
        if (dow(date) === 0) {
          for (const r of daily.readings) r.service = await oca.readingService(r.url);
        }
        const lectRows = lect[date.slice(0, 7)][Number(date.slice(8))] || [];
        tick(date);
        return composeDay(date, { index, daily, lectRows }, isGreatFeast);
      } catch (err) {
        tick(date, err);
        return null;
      }
    }));

    // A failed day keeps whatever was cached before, rather than going blank.
    const records = [];
    for (let i = 0; i < days.length; i++) {
      records.push(fetched[i] || await readJson(dayFile(days[i]), null));
    }
    const ok = records.filter(Boolean);
    const prevSunday = await readJson(dayFile(addDays(start, -7)), null);
    carryWeekDesc(ok, prevSunday ? prevSunday.weekDesc : '');
    for (let i = 0; i < days.length; i++) {
      if (fetched[i]) await writeJson(dayFile(days[i]), fetched[i]);
    }
    const failed = days.filter((d, i) => !fetched[i]);
    return { from: start, to, days: days.length, failed };
  }

  const LIFE_RE = /^https:\/\/www\.oca\.org\/saints\/lives\/\d{4}\/\d{2}\/\d{2}\/\d+(-[\w-]+)?$/;
  const TROP_RE = /^https:\/\/www\.oca\.org\/saints\/troparia\/\d{4}\/\d{2}\/\d{2}\/\d+(-[\w-]+)?$/;

  /** Lives text, icon URLs and hymns for one commemoration, cached by OCA ID. */
  async function saint(id, { lifeUrl, troparUrl, refresh: force } = {}) {
    if (!/^\d+$/.test(String(id))) throw new HttpError(400, 'saint id must be numeric');
    const f = path.join(saintDir, `${id}.json`);
    const cached = await readJson(f, null);
    if (cached && !force) return cached;
    const life = lifeUrl || cached?.lifeUrl;
    if (!life || !LIFE_RE.test(life)) throw new HttpError(400, 'lifeUrl must be an oca.org Lives URL');
    const trop = troparUrl || cached?.troparUrl || '';
    if (trop && !TROP_RE.test(trop)) throw new HttpError(400, 'troparUrl must be an oca.org troparia URL');
    const [lifeData, hymns] = await Promise.all([
      oca.life(life),
      trop ? oca.troparia(trop).catch(err => (err.status === 404 ? [] : Promise.reject(err))) : []
    ]);
    const rec = {
      id: String(id), name: lifeData.name, lifeUrl: life, troparUrl: trop,
      iconLg: lifeData.iconLg, iconSm: lifeData.iconSm,
      paras: lifeData.paras, hymns, fetchedAt: new Date().toISOString()
    };
    await writeJson(f, rec);
    return rec;
  }

  return { getDay, getRange, refresh, saint, setOverrides };
}

/** The Lives-page name for a feast from the readings page, when the two name the
 *  same commemoration. OCA's daily readings page says "Memorial Soul Saturday"
 *  where its Lives page says "Memorial Saturday of Saint Demetrius"; the Lives
 *  name wins. */
export function livesName(feast, commems) {
  let best = null, score = 0;
  for (const c of commems || []) {
    const s = Math.min(nameOverlap(feast, c.name), 1);
    if (s > score) { score = s; best = c; }
  }
  return score >= 0.5 ? best.name : feast;
}

/** A cached day as the app shows it: OCA data, Lives-page feast names, the first
 *  three commemorations selected by default, then the calendar's edits on top. */
export function present(rec, ov, isGreatFeast) {
  if (!rec) return rec;
  const ocaFeasts = [];
  for (const f of rec.feasts || []) {
    const n = livesName(f, rec.commems);
    if (!ocaFeasts.includes(n)) ocaFeasts.push(n);
  }
  const ocaCommems = (rec.commems || []).map((c, i) => ({ ...c, ocaName: c.name, selected: i < 3 }));
  let commems = ocaCommems;
  if (ov && ov.commems) {
    const byId = new Map(ocaCommems.map(c => [c.id, c]));
    const seen = new Set();
    commems = [];
    for (const o of ov.commems) {
      const c = byId.get(o.id);
      if (!c || seen.has(o.id)) continue;
      seen.add(o.id);
      commems.push({ ...c, name: o.name || c.ocaName, selected: o.selected });
    }
    // Commemorations OCA added after the edit go at the end, unselected.
    for (const c of ocaCommems) if (!seen.has(c.id)) commems.push({ ...c, selected: false });
  }
  const feasts = ov && ov.feasts ? ov.feasts : ocaFeasts;
  const greatFeasts = feasts.filter(isGreatFeast);
  for (const c of commems) {
    if (isGreatFeast(c.name) && !greatFeasts.some(g => nameOverlap(g, c.name) >= 0.5 || nameOverlap(c.name, g) >= 0.5)) {
      greatFeasts.push(c.name);
    }
  }
  return {
    ...rec, feasts, ocaFeasts, commems, greatFeasts,
    edited: { feasts: !!(ov && ov.feasts), commems: !!(ov && ov.commems) }
  };
}

