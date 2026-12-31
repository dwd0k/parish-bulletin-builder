// Parsers against saved oca.org pages. If oca.org changes its markup, refresh a
// fixture and these tests say which parser broke.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseDayIndex, parseDailyReadings, parseMonthlyLectionary, parseReadingService, parseLife, parseTroparia,
  pickLiturgyPair, weekDescFromTitle, sundayTitle
} from '../lib/oca.mjs';
import { composeDay, carryWeekDesc, feastMatcher } from '../lib/calendar.mjs';

const fx = name => readFileSync(new URL(`./fixtures/oca/${name}`, import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

test('day index lists commemorations in OCA order with stable IDs', () => {
  const c = parseDayIndex(fx('lives-2026-08-23.html'));
  assert.equal(c.length, 6);
  assert.deepEqual(c.map(x => x.id), ['102377', '102378', '102379', '102380', '102382', '100186']);
  assert.equal(c[2].name, 'Hieromartyr Irenaeus, Bishop of Lyons');
  assert.equal(c[2].lifeUrl, 'https://www.oca.org/saints/lives/2026/08/23/102379-hieromartyr-irenaeus-bishop-of-lyons');
  assert.equal(c[2].troparUrl, 'https://www.oca.org/saints/troparia/2026/08/23/102379-hieromartyr-irenaeus-bishop-of-lyons');
  assert.match(c[0].iconXsm, /^https:\/\/images\.oca\.org\/icons\/xsm\//);
});

test('daily readings: positional title, tone, and bold feasts', () => {
  const d = parseDailyReadings(fx('daily-2026-08-23.html'));
  assert.equal(d.title, '12th SUNDAY AFTER PENTECOST');
  assert.equal(d.tone, 3);
  assert.deepEqual(d.feasts, ['Leavetaking of the Dormition']);
  assert.equal(d.readings.length, 5);
  assert.equal(d.readings[3].ref, '1 Corinthians 15:1-11');
});

test('daily readings on a weekday great feast: no title, no tone, the feast', () => {
  const d = parseDailyReadings(fx('daily-2026-08-15.html'));
  assert.equal(d.title, '');
  assert.equal(d.tone, 0);
  assert.equal(d.feasts.length, 1);
  assert.match(d.feasts[0], /^The Dormition/);
});

test('daily readings when the page never closes its <section>', () => {
  const d = parseDailyReadings(fx('daily-2026-10-27.html'));
  assert.deepEqual(d.readings.map(r => r.ref), ['Colossians 2:20-3:3', 'Luke 11:1-10']);
  assert.equal(d.readings[1].url, 'https://www.oca.org/readings/daily/2026/10/27/2');
  assert.equal(d.feasts.length, 1);
  assert.match(d.feasts[0], /^Righteous Mother Olga of Kwethluk/);
});

test('lectionary: Sunday takes the last unlabeled pair, a weekday feast its own', () => {
  const L = parseMonthlyLectionary(fx('monthly-2026-08.html'));
  const sun = pickLiturgyPair(L[23], { isSunday: true, hasFeast: false });
  assert.deepEqual(sun.refs, ['1 Corinthians 15:1-11', 'Matthew 19:16-26']);
  const dormition = pickLiturgyPair(L[15], { isSunday: false, hasFeast: true });
  assert.equal(dormition.label, 'Theotokos');
  assert.deepEqual(dormition.refs, ['Philippians 2:5-11', 'Luke 10:38-42; 11:27-28']);
});

test('life page: large icon and verbatim paragraphs', () => {
  const l = parseLife(fx('life-102379.html'));
  assert.equal(l.name, 'Hieromartyr Irenaeus, Bishop of Lyons');
  assert.equal(l.iconLg, 'https://images.oca.org/icons/lg/august/0823.irenaeus-lyons.jpg');
  assert.equal(l.paras.length, 12);
  assert.ok(l.paras[0].startsWith('The Hieromartyr Irenaeus, Bishop of Lyons, was born in the year 130'));
  assert.ok(l.paras[1].endsWith('to the dying bishop Pothinus.'));
});

test('troparia page: kind, tone, podoben, and / line markers', () => {
  const h = parseTroparia(fx('troparia-102379.html'));
  assert.deepEqual(h.map(x => [x.kind, x.tone]), [['Troparion', 1], ['Kontakion', 4]]);
  assert.equal(h[1].podoben, '“You were lifted up...”');
  assert.ok(h[1].text.startsWith('As one who lived piously among Hierarchs and who underwent martyrdom, / O divinely-wise one, /'));
});

test('titles become house-style week descriptions', () => {
  assert.equal(weekDescFromTitle('12th SUNDAY AFTER PENTECOST'), '12th Week after Pentecost');
  assert.equal(weekDescFromTitle('FIRST SUNDAY OF LENT'), '1st Week of Lent');
  assert.equal(weekDescFromTitle('ANTIPASCHA. 2nd SUNDAY OF PASCHA'), '2nd Week of Pascha');
  assert.equal(sundayTitle('12th SUNDAY AFTER PENTECOST'), '12th Sunday after Pentecost');
});

test('composed day carries the liturgy pair and week description', () => {
  const day = composeDay('2026-08-23', {
    index: parseDayIndex(fx('lives-2026-08-23.html')),
    daily: parseDailyReadings(fx('daily-2026-08-23.html')),
    lectRows: parseMonthlyLectionary(fx('monthly-2026-08.html'))[23]
  }, feastMatcher(config));
  carryWeekDesc([day]);
  assert.equal(day.weekDesc, '12th Week after Pentecost');
  assert.equal(day.sundayTitle, '12th Sunday after Pentecost');
  assert.deepEqual(day.liturgy, { text: '1 Corinthians 15:1-11; Matthew 19:16-26', label: null });
  // A Leavetaking is not a great feast for the generator.
  assert.deepEqual(day.greatFeasts, []);
});

test('a reading page names its service; a Sunday record carries Saturday evening\'s', () => {
  assert.equal(parseReadingService(fx('reading-2026-12-20-1.html')), 'Vespers, 1st reading, Sunday Before');
  assert.equal(parseReadingService(fx('reading-2026-12-20-4.html')), '7th Matins Gospel');

  const day = services => {
    const daily = parseDailyReadings(fx('daily-2026-12-20.html'));
    if (services) daily.readings.forEach((r, i) => { r.service = services[i]; });
    return composeDay('2026-12-20', { index: [], daily, lectRows: [] }, feastMatcher(config));
  };
  const d = day(['Vespers, 1st reading', 'Vespers, 2nd reading', 'Vespers, 3rd reading', '7th Matins Gospel', 'Epistle', 'Gospel']);
  assert.deepEqual(d.vespers, { text: 'Genesis 14:14-20; Deuteronomy 1:8-11, 15-17; Deuteronomy 10:14-21' });
  assert.deepEqual(d.matins, { text: 'John 20:1-10' });
  // Fetched with none is null; never labelled is absent, so the app can ask for a refresh.
  assert.equal(day(['', '', '', '', 'Epistle', 'Gospel']).vespers, null);
  assert.equal('vespers' in day(null), false);
});

test('great feast matcher: Dormition yes, forefeast no, patronal feast yes', () => {
  const m = feastMatcher(config);
  assert.ok(m('The Dormition (“Falling Asleep”) of our Most Holy Lady, Theotokos and Ever-Virgin Mary'));
  assert.ok(!m('Forefeast of the Elevation of the Cross'));
  assert.ok(m('Holy, Glorious, and All-praised Apostle Andrew the First-Called'));
});

test('feast labels use the Lives-page name when both pages mean the same commemoration', async () => {
  const { livesName } = await import('../lib/calendar.mjs');
  const commems = [{ name: 'Memorial Saturday of Saint Demetrius' }, { name: 'Priestmartyr John Kochurov' }];
  assert.equal(livesName('Memorial Soul Saturday', commems), 'Memorial Saturday of Saint Demetrius');
  assert.equal(livesName('Hieromartyr Archpriest John Kochurov', commems), 'Priestmartyr John Kochurov');
  assert.equal(livesName('Sunday before Elevation', commems), 'Sunday before Elevation');
});

test('first three commemorations are selected; calendar edits rename, reorder and reselect', async () => {
  const { present } = await import('../lib/calendar.mjs');
  const rec = { feasts: ['Memorial Soul Saturday'], commems: ['83', '1', '2', '3', '4'].map((id, i) =>
    ({ id, name: i ? `Saint Number ${id}` : 'Memorial Saturday of Saint Demetrius' })) };
  const m = feastMatcher(config);
  const plain = present(rec, null, m);
  assert.deepEqual(plain.commems.map(c => c.selected), [true, true, true, false, false]);
  assert.deepEqual(plain.feasts, ['Memorial Saturday of Saint Demetrius']);

  const ov = { feasts: ['St. Demetrius Saturday'], commems: [{ id: '3', name: 'Renamed', selected: true }, { id: '83', name: '', selected: false }] };
  const edited = present(rec, ov, m);
  assert.deepEqual(edited.feasts, ['St. Demetrius Saturday']);
  assert.deepEqual(edited.commems.map(c => [c.id, c.name, c.selected]), [
    ['3', 'Renamed', true], ['83', 'Memorial Saturday of Saint Demetrius', false],
    ['1', 'Saint Number 1', false], ['2', 'Saint Number 2', false], ['4', 'Saint Number 4', false]
  ]);
});
