# Parish Bulletin Builder

Builds the weekly email bulletin for Saint Andrew the First-Called Orthodox Church
(OCA), New Port Richey, FL. It keeps a parish events calendar, pulls the day's
commemorations, Lives and hymns from oca.org, lets you pick an icon for each
commemoration, and saves drafts and finals. The output is copied into Realm, and a
final can also be written to the Obsidian vault as Markdown.

There is no AI in this app. Every liturgical value is a lookup or a template, and
OCA text is used verbatim.

## Using the code

The repo has two parts worth reusing: the web app, and the oca.org scraper underneath
it. Both need Node 22 or later and nothing else (no `npm install`). Commands below run
from the repo folder.

### The web app

```bash
node server.mjs
```

Open **http://127.0.0.1:8800**; stop it with Ctrl+C. It keeps everything in `data/`
(see "Data" below) and reaches out only to oca.org, plus Wikimedia Commons when you
search for an icon. `config.json` holds the parish-specific settings: the parish name,
which feasts count as great feasts (the patronal feast is in that list), and the vault
folder a final can be written to. Adjust those for another parish.

### The OCA scraper

oca.org has no API, so `lib/oca.mjs` reads OCA's public pages and returns plain data:

```js
import { createOcaClient } from './lib/oca.mjs';

const oca = createOcaClient();
const commems = await oca.dayIndex('2026-12-06');
// [{ id, name, slug, lifeUrl, troparUrl, iconXsm, description }, ...] in OCA's order
const day = await oca.daily('2026-12-06');
// { title: "27th SUNDAY AFTER PENTECOST", tone: 2, feasts, readings, commemText }
const lect = await oca.lectionary(2026, 12);
// { 6: [{ refs: ["Hebrews 13:17-21", "Luke 6:17-23"], label: "Saint" },
//       { refs: ["Ephesians 6:10-17", "Luke 17:12-19"], label: null }], ... }
const life = await oca.life(commems[0].lifeUrl);
// { name, iconLg, iconSm, paras: [...] }  verbatim Lives paragraphs
const hymns = await oca.troparia(commems[0].troparUrl);
// [{ kind, tone, podoben, text }, ...]
```

The client fetches one page at a time, a quarter second apart, identifies itself in
its User-Agent, and backs off when oca.org answers 429. Keep it that way.

`createCalendar({ dataDir, oca, config })` in `lib/calendar.mjs` adds the cache the app
uses: `refresh(from, to)` fetches a date range into `data/calendar/`, `getDay(date)`
and `getRange(from, to)` read it back (with any edits made on the app's calendar), and
`saint(id, { lifeUrl, troparUrl })` caches a Life and its hymns under `data/saints/`.

For a whole date range as one JSON file, without writing code:

```bash
node pco-calendar/scripts/oca_export.mjs 2026-12-01 2026-12-31 december.json
```

Each day carries its Sunday title, tone, feasts, every commemoration (with its Lives
link, and Lives paragraphs and icon for the selected ones), the lectionary pairs, and
links to OCA's Lives and readings pages. Uncached days are fetched into `data/` first.

The parsers are tested against saved OCA pages in `test/fixtures/oca/` (`npm test`).
If oca.org changes its layout, save a fresh copy of the changed page over its fixture
and the failing test names the parser to fix.

`pco-calendar/` uses this export to build Planning Center Calendar events; its README
covers that.

## Running it

```bash
cd /Users/daniel/Code/parish-bulletin-builder && node server.mjs
```

Then open **http://127.0.0.1:8800**. Stop it with Ctrl+C.

It needs Node 22 or later and nothing else: no `npm install`. `npm start` and
`npm test` work too. The server listens on 127.0.0.1 only, so nothing outside this
Mac can reach it.

## The two tabs

**Calendar** is the parish schedule. The month grid shows each day's OCA feasts and
the parish's events.

- **Refresh OCA data** fetches the next eight weeks (and the week before) from oca.org
  into the local cache. It takes about half a minute and shows progress. Hatched days
  are not cached yet; **Fetch this month from OCA** appears when the month you are
  looking at has some.
- **Generate services** adds a Saturday Great Vespers, a Sunday Divine Liturgy titled
  from OCA ("Divine Liturgy - 20th Sunday after Pentecost, Tone 3"), and an untimed
  entry for each weekday great feast. It never overwrites an event you edited and never
  recreates one you deleted. Opening a new bulletin runs it for that bulletin's weeks.
- Click a day, or an event on the grid, to edit it in the day panel. Changes collect
  there until you press **Save** (or **Discard**); leaving a day with unsaved changes
  asks first.
- Feasts can be renamed, removed or added.
- On a day with a Liturgy, the Liturgy holds one list: the day's commemorations, the
  Readings line, and lines you add, in any order (the arrows move a line up or down,
  so a line announcing a baptism can sit between commemorations). Unarranged, the
  commemorations come first, then Readings, then new lines. Each commemoration's
  checkbox says whether a new bulletin starts with it selected (the first three, in
  OCA order, until you change it), and its name can be edited. On a day with no
  Liturgy the commemorations are listed on their own. Edits survive Refresh OCA data;
  **Reset to OCA** undoes them.
- Feast labels come from the bold line on OCA's daily readings page. When that line
  and the Lives page name the same commemoration differently ("Memorial Soul
  Saturday" versus "Memorial Saturday of Saint Demetrius"), the Lives name is used.
- Each event has a time, title, kind, sub-lines (each can be bold, as a sub-heading),
  and **show in bulletins** to hide it without deleting it. A Liturgy's **list saints**
  and **list readings** decide whether it shows its selected saints and readings when
  it appears in an earlier Sunday's bulletin. A
  Saturday Vespers carries the confession or catechism line and the rotation control:
  normal, skip this week, or skip and push forward. Push moves the rotation anchor a
  week, so the shift sticks for every later Saturday.

**Bulletin** is the email for one Sunday.

1. **Date.** Any date. If it is not in the OCA cache, a button fetches it.
2. **Commemorations.** The day's list in the calendar's order, each linked to its OCA
   Lives page, with the calendar's selections checked (the first three by default) and
   the rest ready to tick. Check, rename, and reorder what appears under this Sunday's
   Liturgy. The first checked item names the file unless you type one.
3. **Schedule.** Seeded from the calendar's visible events, from the Monday of this
   week through six weeks ahead, so events earlier in the week appear above Saturday
   Vespers. Rows through next Sunday start checked; anything later, great feasts
   included, starts unchecked. **Carry over** lists the rows checked in the last saved
   bulletin that this one lacks or words differently (dates added by hand, a retitled
   service, an extra sub-line) and brings in the ones you tick. Each row's sub-lines come in the order arranged on the calendar and
   can be moved here too; new ones go at the end, below Readings. The Vespers the
   evening before lists its Old Testament readings, when OCA has any, and Sunday's
   Matins Gospel; **list readings and Matins Gospel** turns them off, or on for a later
   Saturday. This Sunday's
   commemorations are section 2's, live: reorder either place and the other follows.
   Its readings line offers the day's other lectionary pairs. **+ Add date**
   adds a row for any date, earlier or later.
4. **News.** Optional; omitted when empty. **Carry over** lists the last saved
   bulletin's items and copies in the ones you tick.
5. **Write-ups & hymns.** Tick a commemoration to include its OCA Lives text (two
   paragraphs by default) with a **read more** link. Tick its troparion or kontakion
   to add it verbatim with its tone and podoben. Hymns can also be pasted by hand.
6. **Icons.** One image per selected commemoration. Choose the OCA large icon, search
   Wikimedia Commons (medium and large only, shortest side 400px or more, with size
   and license shown), paste any image URL, or open a Google Images search in the
   browser and paste the image address from there. The chosen image renders under the
   commemoration's name.

The output panel shows the email as Markdown or HTML. **Copy for Realm** puts rich
HTML and plain Markdown on the clipboard together. **Save final** stores a final copy
and, with the box ticked, writes the `.md` to the vault folder. If the vault already
has that file it asks before replacing it.

## Saving

- A draft saves itself a second after each change. Opening a date with nothing saved
  writes nothing until the first edit.
- **Saved bulletins** (top right) lists every bulletin with its status. Open one to
  keep editing; delete removes its draft, finals, and icon files from the app (a file
  already in the vault stays).
- A final keeps every version: each **Save final** appends one.
- The calendar is one-way. Editing an event changes the default for new bulletins and
  never touches a saved draft or final. In a draft, **Reseed from calendar** rebuilds
  the schedule from the calendar, keeping rows you added by hand.

## Images in the email

The email's `<img>` points at the image where it is hosted (oca.org or Wikimedia
Commons), sized to fit 300 by 400 pixels. If Realm drops images on paste,
**Download** on the icon card saves the copy this app kept, for uploading in Realm's
editor. Commons images carry their license and credit on the card; check the license
before using an image that is not public domain or CC0.

## Data

Everything lives in `data/`, which git ignores:

| Path | Holds |
|---|---|
| `data/calendar/YYYY-MM-DD.json` | OCA cache: title, tone, week description, feasts, commemorations, readings, lectionary pairs |
| `data/saints/<OCA id>.json` | Lives paragraphs, troparia and kontakia, icon URLs, by OCA numeric ID |
| `data/overrides/YYYY-MM-DD.json` | The calendar's edits to that day's feasts and commemorations |
| `data/events.json` | Parish events, the rotation anchor, and deleted standing services |
| `data/bulletins/YYYY-MM-DD.json` | One bulletin: editor state and every final |
| `data/bulletins/YYYY-MM-DD/images/` | The icon files chosen for that bulletin |

Copying `data/` to another machine moves everything.

## Configuration

`config.json` holds the standing content and settings:

- `parish`: church name, troparion, clergy contact, address, website and Facebook links, service times, the two
  footnotes, and `confCatAnchor` (a Saturday known to be Catechism). The anchor is
  copied into `data/events.json` the first time the calendar is used, and from then
  on the copy there is the one that counts; push moves it.
- `vaultDir`: where **Save final** writes the `.md`.
- `calendar`: how many days back and ahead **Refresh OCA data** covers.
- `feastPatterns` and `feastExclude`: which OCA feasts count as great feasts for the
  generator. The patronal feast of St. Andrew is in the list.
- `port` and `host`.

Restart the server after editing it.

## OCA sourcing

| Page | Used for |
|---|---|
| `oca.org/saints/lives/YYYY/MM/DD` | Commemorations in order, with numeric IDs, Lives and troparia links, small icons |
| `oca.org/readings/daily/YYYY/MM/DD` | Positional title ("12th SUNDAY AFTER PENTECOST"), tone, bold feasts |
| `oca.org/readings/monthly/YYYY/MM` | Epistle and Gospel pairs with their labels |
| `oca.org/readings/daily/YYYY/MM/DD/N` | Sundays only: which service each reading belongs to, for Saturday Vespers' readings and the Matins Gospel |
| A Lives page | Verbatim paragraphs and the large icon |
| A troparia page | Troparion and kontakion, with tone and podoben |

The Liturgy readings are the last unlabeled lectionary pair on a Sunday (the
resurrectional pair), and the feast's labeled pair on a weekday great feast. This is
the skill's "last pair" rule, made exact by the lectionary's label column.

oca.org refuses bursts of requests (HTTP 429). The app fetches one page at a time, a
quarter second apart, and backs off when refused. If a refresh reports failed days,
run it again a minute later.

If oca.org changes its page layout, `npm test` against the saved pages in
`test/fixtures/oca/` still passes, but a refresh will return empty days. Save a fresh
copy of the changed page over its fixture and the failing test names the parser to fix.

## Tests

```bash
cd /Users/daniel/Code/parish-bulletin-builder && npm test
```

## Running on a web server later

The server binds to 127.0.0.1 and has no login, which is right for one Mac. Before
putting it anywhere else, put it behind the host's authentication, serve it over
HTTPS, and set `host` in `config.json`. Writes are already limited to same-origin JSON
requests, and pasted image URLs cannot reach private network addresses.
`BULLETIN_DATA_DIR`, `BULLETIN_VAULT_DIR`, `PORT`, and `HOST` override the config for a
deployment. The vault export only makes sense on a machine that has the vault.

## Planning Center calendar

`pco-calendar/` builds the parish's Planning Center Calendar events: daily saints from
this app's OCA code and cache, and fasting days from orthocal.info, as `.ics` files to
import in Planning Center. Its README has the commands:
[pco-calendar/README.md](pco-calendar/README.md).
