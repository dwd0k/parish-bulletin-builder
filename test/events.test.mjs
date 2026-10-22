// The events calendar: generation, edits that stick, deletions that stick, and
// the confession/catechism rotation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createEvents, confCatFor, sortEvents } from '../lib/events.mjs';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
config.parish.confCatAnchor = '2099-01-03';

// A fake OCA cache: Sundays have titles, 2099-01-06 is Theophany.
const calendar = {
  async getDay(date) {
    const dow = new Date(date + 'T12:00:00Z').getUTCDay();
    return {
      date, cached: true,
      sundayTitle: dow === 0 ? `Sunday ${date}` : '', tone: dow === 0 ? 5 : 0,
      feasts: date === '2099-01-06' ? ['The Holy Theophany of Our Lord'] : [],
      greatFeasts: date === '2099-01-06' ? ['The Holy Theophany of Our Lord'] : []
    };
  }
};
const fresh = () => createEvents({ dataDir: mkdtempSync(path.join(tmpdir(), 'pbb-ev-')), config });
const FROM = '2099-01-01', TO = '2099-01-31';

test('generate creates Saturday Vespers, Sunday Liturgy and weekday great feasts', async () => {
  const ev = fresh();
  const r = await ev.generate(FROM, TO, calendar);
  const { events } = await ev.list(FROM, TO);
  assert.equal(r.created, events.length);
  assert.equal(events.filter(e => e.kind === 'vespers').length, 5);
  assert.equal(events.filter(e => e.kind === 'liturgy').length, 4);
  const theophany = events.find(e => e.kind === 'other');
  assert.equal(theophany.date, '2099-01-06');
  assert.equal(theophany.time, '');
  const lit = events.find(e => e.date === '2099-01-04');
  assert.equal(lit.title, 'Divine Liturgy - Sunday 2099-01-04, Tone 5');
  assert.equal(events.find(e => e.date === '2099-01-03').cc, 'Followed by Catechism');
  assert.equal(events.find(e => e.date === '2099-01-10').cc, 'Followed by Confession');
});

test('regenerating leaves edited events alone and does not resurrect deleted ones', async () => {
  const ev = fresh();
  await ev.generate(FROM, TO, calendar);
  let { events } = await ev.list(FROM, TO);
  const lit = events.find(e => e.date === '2099-01-11');
  await ev.update(lit.id, { title: 'Hierarchical Divine Liturgy', subs: [{ text: 'Potluck after', heading: true }] });
  const vesp = events.find(e => e.date === '2099-01-17');
  await ev.remove(vesp.id);
  const r = await ev.generate(FROM, TO, calendar);
  assert.equal(r.created, 0);
  ({ events } = await ev.list(FROM, TO));
  const lit2 = events.find(e => e.id === lit.id);
  assert.equal(lit2.title, 'Hierarchical Divine Liturgy');
  assert.deepEqual(lit2.subs, [{ text: 'Potluck after', heading: true }]);
  assert.ok(!events.some(e => e.date === '2099-01-17' && e.kind === 'vespers'));
});

test('hiding an event keeps it and is not an edit', async () => {
  const ev = fresh();
  await ev.generate(FROM, TO, calendar);
  const { events } = await ev.list(FROM, TO);
  const v = await ev.update(events[0].id, { visible: false });
  assert.equal(v.visible, false);
  assert.equal(v.edited, false);
});

test('manual events sort by time, untimed last', async () => {
  const ev = fresh();
  await ev.create({ date: '2099-01-08', title: 'Akathist', time: '6:30pm' });
  await ev.create({ date: '2099-01-08', title: 'Name day', time: '' });
  await ev.create({ date: '2099-01-08', title: 'Choir', time: '10am' });
  const { events } = await ev.list('2099-01-08', '2099-01-08');
  assert.deepEqual(events.map(e => e.title), ['Choir', 'Akathist', 'Name day']);
});

test('skip blanks one week; push blanks it and flips the later weeks', async () => {
  const ev = fresh();
  await ev.generate(FROM, TO, calendar);
  await ev.confCat('2099-01-10', 'skip');
  let { events } = await ev.list(FROM, TO);
  const cc = d => events.find(e => e.date === d && e.kind === 'vespers').cc;
  assert.equal(cc('2099-01-10'), '');
  // Skip leaves the rotation alone.
  assert.equal(cc('2099-01-17'), 'Followed by Catechism');
  assert.equal(cc('2099-01-24'), 'Followed by Confession');
  assert.equal(cc('2099-01-31'), 'Followed by Catechism');

  await ev.confCat('2099-01-24', 'push');
  ({ events } = await ev.list(FROM, TO));
  assert.equal(cc('2099-01-24'), '');
  // The Confession that was due on the 24th moves to the 31st.
  assert.equal(cc('2099-01-31'), 'Followed by Confession');
  // Earlier weeks keep their lines.
  assert.equal(cc('2099-01-03'), 'Followed by Catechism');
  assert.equal(cc('2099-01-17'), 'Followed by Catechism');
});

test('confCatFor alternates from the anchor', () => {
  assert.equal(confCatFor('2026-08-22', '2026-08-22'), 'Catechism');
  assert.equal(confCatFor('2026-08-29', '2026-08-22'), 'Confession');
  assert.equal(confCatFor('2026-08-15', '2026-08-22'), 'Confession');
});

test('sortEvents orders by date first', () => {
  const s = sortEvents([{ date: '2099-01-02', time: '9am' }, { date: '2099-01-01', time: '' }]);
  assert.deepEqual(s.map(e => e.date), ['2099-01-01', '2099-01-02']);
});

test('a feast event keyed by its old name is taken over, and a deleted one stays deleted', async () => {
  const { writeFileSync } = await import('node:fs');
  const make = (extra) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'pbb-ev-'));
    writeFileSync(path.join(dir, 'events.json'), JSON.stringify({
      settings: { confCatAnchor: '2099-01-03' }, suppressed: extra.suppressed || [],
      events: extra.events || []
    }));
    return createEvents({ dataDir: dir, config });
  };
  const old = { id: 'old-1', genKey: '2099-01-06|feast|the-holy-theophany-of-our-lord', date: '2099-01-06',
    kind: 'other', time: '', title: 'The Holy Theophany of Our Lord', subs: [], generated: true, edited: false, visible: true };
  const ev = make({ events: [old] });
  await ev.generate(FROM, TO, calendar);
  const feasts = (await ev.list('2099-01-06', '2099-01-06')).events.filter(e => e.kind === 'other');
  assert.deepEqual(feasts.map(e => [e.id, e.genKey]), [['old-1', '2099-01-06|feast|0']]);

  const ev2 = make({ suppressed: ['2099-01-06|feast|the-holy-theophany-of-our-lord'] });
  await ev2.generate(FROM, TO, calendar);
  assert.equal((await ev2.list('2099-01-06', '2099-01-06')).events.filter(e => e.kind === 'other').length, 0);
});

test('arranging a Liturgy\'s sub-lines keeps its title updating and keeps the arrangement', async () => {
  const ev = fresh();
  await ev.generate(FROM, TO, calendar);
  const lit = (await ev.list('2099-01-04', '2099-01-04')).events[0];
  const subs = [{ type: 'commem', id: '1' }, { text: 'Baptism', heading: true }, { type: 'commem', id: '2' }, { type: 'readings' }];
  const saved = await ev.update(lit.id, { subs });
  assert.deepEqual(saved.subs, subs);
  assert.equal(saved.edited, false);
  const retitled = { async getDay(date) { const d = await calendar.getDay(date); return { ...d, sundayTitle: d.sundayTitle && 'Renamed Sunday' }; } };
  await ev.generate(FROM, TO, retitled);
  const after = (await ev.list('2099-01-04', '2099-01-04')).events[0];
  assert.equal(after.title, 'Divine Liturgy - Renamed Sunday, Tone 5');
  assert.deepEqual(after.subs, subs);
});
