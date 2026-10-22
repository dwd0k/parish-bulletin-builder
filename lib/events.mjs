// Parish events: the source of truth for every bulletin's schedule.
// data/events.json = { settings: {confCatAnchor}, events: [...], suppressed: [genKey] }
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { addDays, daysBetween, dow, eachDay, isIso, readJson, todayIso, writeJson } from './util.mjs';
import { HttpError } from './store.mjs';

const KINDS = new Set(['vespers', 'liturgy', 'other']);

/** "4pm", "10:30 AM", "6:30pm" -> minutes after midnight; untimed -> null. */
export function timeMinutes(t) {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m?\.?\s*$/i.exec(String(t || ''));
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === 'p') h += 12;
  return h * 60 + Number(m[2] || 0);
}

export function sortEvents(list) {
  return list.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const ta = timeMinutes(a.time), tb = timeMinutes(b.time);
    if (ta == null && tb == null) return 0;
    if (ta == null) return 1;
    if (tb == null) return -1;
    return ta - tb;
  });
}

/** Saturday parity from the anchor: the anchor week is Catechism. */
export function confCatFor(satIso, anchor) {
  const weeks = Math.round(daysBetween(anchor, satIso) / 7);
  return ((weeks % 2) + 2) % 2 === 0 ? 'Catechism' : 'Confession';
}

/** Sub-lines under an event, in display order. Three kinds:
 *  {text, heading}       a line typed by hand (heading = bold)
 *  {type:'commem', id}   where one of the day's commemorations sits (a Liturgy's)
 *  {type:'readings'}     where the Readings line sits (a Liturgy's) */
function cleanSubs(subs) {
  if (!Array.isArray(subs)) return [];
  return subs.map(s => {
    if (typeof s === 'string') return { text: s, heading: false };
    if (s?.type === 'commem' && /^\d+$/.test(String(s.id))) return { type: 'commem', id: String(s.id) };
    if (s?.type === 'readings') return { type: 'readings' };
    return { text: String(s?.text ?? ''), heading: !!s?.heading, ...(s?.gen ? { gen: true } : {}) };
  });
}

/** What the generator wants on a given day. Calendar record may be null (not cached). */
export function standingFor(date, cal, parish, anchor) {
  const out = [];
  const w = dow(date);
  if (w === 6) {
    out.push({
      genKey: `${date}|vespers`, date, kind: 'vespers', time: parish.vespersTime,
      title: 'Great Vespers', subs: [], cc: 'Followed by ' + confCatFor(date, anchor)
    });
  }
  if (w === 0) {
    const name = cal ? (cal.sundayTitle || cal.greatFeasts?.[0] || cal.feasts?.[0] || '') : '';
    const tone = cal && cal.tone ? ', Tone ' + cal.tone : '';
    // A great feast on a Sunday with its own positional title rides as a sub-line.
    const feastSubs = cal && cal.sundayTitle
      ? (cal.greatFeasts || []).map(f => ({ text: f, heading: false, gen: true })) : [];
    out.push({
      genKey: `${date}|liturgy`, date, kind: 'liturgy', time: parish.liturgyTime,
      title: name ? `Divine Liturgy - ${name}${tone}` : 'Divine Liturgy', subs: feastSubs, cc: ''
    });
  }
  if (w !== 0 && cal) {
    // Keyed by position, not name, so renaming a feast on the calendar retitles
    // its event instead of creating a second one.
    (cal.greatFeasts || []).forEach((f, i) => {
      out.push({ genKey: `${date}|feast|${i}`, date, kind: 'other', time: '', title: f, subs: [], cc: '' });
    });
  }
  return out;
}

/* Feast events made before 2026-10-13 were keyed by name ("date|feast|the-name").
   They are taken over by the positional key on the next generate, and a deleted one
   still counts as deleted. */
const legacyFeastKey = (k, date) => k && k.startsWith(`${date}|feast|`) && !/\|\d+$/.test(k);
function legacyFeastSuppressed(db, want) {
  return want.kind === 'other' && db.suppressed.some(k => legacyFeastKey(k, want.date));
}
function adoptLegacyFeast(db, want) {
  if (want.kind !== 'other') return null;
  const ev = db.events.find(e => e.generated && legacyFeastKey(e.genKey, want.date));
  if (ev) ev.genKey = want.genKey;
  return ev || null;
}

export function createEvents({ dataDir, config }) {
  const file = path.join(dataDir, 'events.json');
  let chain = Promise.resolve();
  // Serialize every read-modify-write so two quick edits cannot lose one another.
  const withDb = fn => {
    const run = chain.then(async () => {
      const db = await readJson(file, null) || {
        settings: { confCatAnchor: config.parish.confCatAnchor }, events: [], suppressed: []
      };
      db.settings = db.settings || { confCatAnchor: config.parish.confCatAnchor };
      db.suppressed = db.suppressed || [];
      const result = await fn(db);
      if (result && result.__write !== false) await writeJson(file, db);
      return result?.value ?? result;
    });
    chain = run.catch(() => {});
    return run;
  };
  const read = fn => withDb(async db => ({ __write: false, value: await fn(db) }));
  const find = (db, id) => {
    const ev = db.events.find(e => e.id === id);
    if (!ev) throw new HttpError(404, 'no event ' + id);
    return ev;
  };

  function list(from, to) {
    if (!isIso(from) || !isIso(to)) throw new HttpError(400, 'from/to must be YYYY-MM-DD');
    return read(db => ({
      settings: db.settings,
      events: sortEvents(db.events.filter(e => e.date >= from && e.date <= to))
    }));
  }

  function create(body) {
    if (!isIso(body?.date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
    const kind = KINDS.has(body.kind) ? body.kind : 'other';
    return withDb(db => {
      const now = new Date().toISOString();
      const ev = {
        id: randomUUID(), date: body.date, time: String(body.time || ''), title: String(body.title || ''),
        kind, subs: cleanSubs(body.subs), showCommems: !!body.showCommems, showReadings: !!body.showReadings,
        visible: body.visible !== false, generated: false, genKey: null, edited: false,
        cc: String(body.cc || ''), ccLocked: !!body.cc, createdAt: now, updatedAt: now
      };
      db.events.push(ev);
      return ev;
    });
  }

  function update(id, patch) {
    return withDb(db => {
      const ev = find(db, id);
      if (patch.date !== undefined && !isIso(patch.date)) throw new HttpError(400, 'date must be YYYY-MM-DD');
      if (patch.kind !== undefined && !KINDS.has(patch.kind)) throw new HttpError(400, 'bad kind');
      // Editing the line itself stops the generator retitling it; arranging its
      // sub-lines only stops the generator touching the sub-lines.
      for (const k of ['date', 'time', 'title', 'kind']) {
        if (patch[k] === undefined) continue;
        ev[k] = String(patch[k]);
        ev.edited = true;
      }
      if (patch.subs !== undefined) { ev.subs = cleanSubs(patch.subs); ev.subsEdited = true; }
      for (const k of ['showCommems', 'showReadings', 'visible']) {
        if (patch[k] !== undefined) ev[k] = !!patch[k];
      }
      if (patch.cc !== undefined) { ev.cc = String(patch.cc); ev.ccLocked = true; }
      ev.updatedAt = new Date().toISOString();
      return ev;
    });
  }

  function remove(id) {
    return withDb(db => {
      const ev = find(db, id);
      db.events = db.events.filter(e => e !== ev);
      // A deleted standing service stays deleted; the generator will not bring it back.
      if (ev.genKey && !db.suppressed.includes(ev.genKey)) db.suppressed.push(ev.genKey);
      return { id, deleted: true };
    });
  }

  /** Create missing standing services; refresh unedited generated ones. */
  function generate(from, to, calendar) {
    if (!isIso(from) || !isIso(to) || to < from) throw new HttpError(400, 'from/to must be YYYY-MM-DD');
    return withDb(async db => {
      const today = todayIso();
      let created = 0, updated = 0;
      const now = new Date().toISOString();
      for (const date of eachDay(from, to)) {
        const day = await calendar.getDay(date);
        const cal = day && day.cached ? day : null;
        for (const want of standingFor(date, cal, config.parish, db.settings.confCatAnchor)) {
          if (db.suppressed.includes(want.genKey) || legacyFeastSuppressed(db, want)) continue;
          const have = db.events.find(e => e.genKey === want.genKey) || adoptLegacyFeast(db, want);
          if (!have) {
            db.events.push({
              id: randomUUID(), ...want, showCommems: false, showReadings: false, visible: true,
              generated: true, edited: false, ccLocked: false, createdAt: now, updatedAt: now
            });
            created++;
            continue;
          }
          let changed = false;
          if (!have.edited) {
            for (const k of ['title', 'time']) {
              if (have[k] !== want[k]) { have[k] = want[k]; changed = true; }
            }
          }
          if (!have.edited && !have.subsEdited) {
            const keep = (have.subs || []).filter(s => !s.gen);
            const subs = [...want.subs, ...keep];
            if (JSON.stringify(subs) !== JSON.stringify(have.subs)) { have.subs = subs; changed = true; }
          }
          // Past Saturdays keep the line they went out with.
          if (want.kind === 'vespers' && !have.ccLocked && date >= today && have.cc !== want.cc) {
            have.cc = want.cc; changed = true;
          }
          if (changed) { have.updatedAt = now; updated++; }
        }
      }
      return { created, updated };
    });
  }

  /** The old Section 3 control, applied to one Saturday's stored Vespers. */
  function confCat(sat, mode) {
    if (!isIso(sat) || dow(sat) !== 6) throw new HttpError(400, 'weekOf must be a Saturday YYYY-MM-DD');
    if (!['normal', 'skip', 'push'].includes(mode)) throw new HttpError(400, 'mode must be normal, skip or push');
    return withDb(db => {
      const ev = db.events.find(e => e.date === sat && e.kind === 'vespers');
      if (!ev) throw new HttpError(404, 'no Vespers on ' + sat + '. Generate services first.');
      const now = new Date().toISOString();
      if (mode === 'normal') {
        ev.ccLocked = false;
        ev.cc = 'Followed by ' + confCatFor(sat, db.settings.confCatAnchor);
      } else {
        ev.cc = '';
        ev.ccLocked = true;
      }
      if (mode === 'push') {
        // Moving the anchor a week flips every later Saturday, which is the push.
        db.settings.confCatAnchor = addDays(db.settings.confCatAnchor, 7);
        for (const e of db.events) {
          if (e.kind === 'vespers' && e.date > sat && !e.ccLocked) {
            e.cc = 'Followed by ' + confCatFor(e.date, db.settings.confCatAnchor);
            e.updatedAt = now;
          }
        }
      }
      ev.updatedAt = now;
      return { settings: db.settings, event: ev };
    });
  }

  return { list, create, update, remove, generate, confCat };
}
