#!/usr/bin/env node
// Export OCA saints data for a date range, through the parish bulletin builder's own
// OCA code and cache, so the calendar and the bulletin read the same commemorations.
//
//   node scripts/oca_export.mjs 2026-10-18 2027-01-31 out/oca_2026-10-18_2027-01-31.json
//   node scripts/oca_export.mjs --refresh 2026-10-18 2026-10-24 out/oca_week.json
//
// Days missing from the bulletin builder's cache are fetched from oca.org into that
// cache (the same refresh its Calendar tab runs); --refresh refetches every day.
// Lives text for each selected commemoration comes from the same saint cache. Edits
// made in the bulletin's calendar (renamed feasts, chosen commemorations) carry over.
// Reads oca.org only; writes only the bulletin builder's data/ cache and the output.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// This script lives in pco-calendar/scripts inside the bulletin builder repo.
const BULLETIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { createOcaClient } = await import(path.join(BULLETIN, 'lib/oca.mjs'));
const { createCalendar } = await import(path.join(BULLETIN, 'lib/calendar.mjs'));
const { addDays, eachDay, isIso } = await import(path.join(BULLETIN, 'lib/util.mjs'));

const args = process.argv.slice(2);
const force = args[0] === '--refresh';
if (force) args.shift();
const [from, to, outPath] = args;
if (!isIso(from) || !isIso(to) || to < from || !outPath) {
  console.error('usage: node scripts/oca_export.mjs [--refresh] <from YYYY-MM-DD> <to YYYY-MM-DD> <out.json>');
  process.exit(1);
}

const config = JSON.parse(readFileSync(path.join(BULLETIN, 'config.json'), 'utf8'));
const dataDir = process.env.BULLETIN_DATA_DIR || path.join(BULLETIN, 'data');
const calendar = createCalendar({ dataDir, oca: createOcaClient(), config });

/** One updating progress line: done/total, rate, ETA. */
function progress(label) {
  const t0 = Date.now();
  return (done, total) => {
    const secs = (Date.now() - t0) / 1000;
    const rate = done / Math.max(secs, 0.001);
    const eta = rate > 0 ? Math.round((total - done) / rate) : 0;
    process.stderr.write(`\r${label} ${done}/${total}  ${rate.toFixed(1)}/s  ETA ${eta}s   `);
    if (done === total) process.stderr.write('\n');
  };
}

// 1. Make sure every day is in the cache. refresh() takes at most 120 days and
//    starts at the preceding Sunday, so go in 100-day chunks.
const days = eachDay(from, to);
let need = force ? days : [];
if (!force) {
  for (const d of days) if (!(await calendar.getDay(d)).cached) need.push(d);
}
const failed = [];
for (let i = 0; i < need.length; i += 100) {
  const chunk = need.slice(i, i + 100);
  const show = progress(`oca.org days (${chunk[0]}..${chunk[chunk.length - 1]})`);
  const r = await calendar.refresh(chunk[0], chunk[chunk.length - 1], p => show(p.done, p.total));
  failed.push(...r.failed);
}

// 2. Lives for the selected commemorations of each day.
const records = [];
for (const d of days) records.push(await calendar.getDay(d));
const wanted = records.flatMap(r => (r.cached ? r.commems.filter(c => c.selected) : []));
const lives = {};
const icons = {};
const showLives = progress('Lives');
let n = 0;
for (const c of wanted) {
  try {
    const s = await calendar.saint(c.id, { lifeUrl: c.lifeUrl, troparUrl: c.troparUrl });
    lives[c.id] = s.paras || [];
    icons[c.id] = s.iconLg || '';
  } catch (err) {
    lives[c.id] = [];
    failed.push(`life ${c.id} (${err.message || err})`);
  }
  showLives(++n, wanted.length);
}

// 3. Write the export.
const out = records.map(r => {
  if (!r.cached) return { date: r.date, dow: r.dow, cached: false };
  const [y, m, dd] = r.date.split('-');
  return {
    date: r.date,
    dow: r.dow,
    cached: true,
    sundayTitle: r.sundayTitle,
    tone: r.tone,
    feasts: r.feasts,
    commems: r.commems.map(c => ({
      id: c.id, name: c.name, selected: c.selected, lifeUrl: c.lifeUrl,
      lives: c.selected ? lives[c.id] || [] : [],
      iconLg: c.selected ? icons[c.id] || '' : ''
    })),
    lectionary: r.lectionary,
    livesUrl: `https://www.oca.org/saints/lives/${y}/${m}/${dd}`,
    readingsUrl: r.readingsUrl
  };
});
mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log(`${outPath}: ${out.length} days, ${out.filter(r => !r.cached).length} not cached, ${wanted.length} Lives`);
if (failed.length) {
  console.log(`failed (${failed.length}): ${failed.join(', ')}`);
  process.exitCode = 2;
}
