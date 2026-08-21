# Parish Bulletin Builder

A single self-contained HTML page that assembles the weekly email bulletin for
Saint Andrew the First-Called Orthodox Church (OCA), New Port Richey, FL.

Pick a date, choose and order the commemorations, set the schedule, type any news,
then copy the result into Realm. Nothing is stored: no backend, no database, no
localStorage, no login. Close the tab and the session is gone.

There is no AI in this app. Every liturgical value is a lookup or a template.

## Running it

`bulletin.html` is the whole program. Open it in a browser, or serve it from any
static host:

```bash
python3 -m http.server 8731
```

Then visit `http://127.0.0.1:8731/bulletin.html`.

Deploying means uploading that one file. It works from any subpath and requests
nothing but `orthocal.info`.

Note: the "Copy for Realm" button uses the async clipboard API, which browsers
only allow on `https://` or `localhost`. Opened straight off the disk with
`file://` it falls back to a selection copy, which usually still works but is less
reliable. Serve it rather than double-clicking it.

## Data

Liturgical data comes from the [orthocal.info](https://orthocal.info) API, Slavic
tradition on the Gregorian calendar, which is the OCA's Revised Julian reckoning:

- `GET /api/slavic/gregorian/{year}/{month}/` for the calendar grid and upcoming dates
- `GET /api/slavic/gregorian/{year}/{month}/{day}/` for the selected day

Fields used:

| Field | Used for |
|---|---|
| `titles[0]` | the "Nth Sunday after Pentecost" descriptor and the week description |
| `summary_title` | descriptor for a weekday feast |
| `tone` | the tone on the liturgy line (omitted when 0, as on feasts of the Lord) |
| `abbreviated_reading_indices` + `readings` | the Epistle and Gospel for the liturgy |
| `feasts` / `saints` | the commemoration candidates |
| `stories` | the saint write-ups, paired to commemorations positionally with a title-overlap check |
| `feast_level` / `feast_level_description` | feast badge, calendar dots, which upcoming dates to offer |

`abbreviated_reading_indices` was backtested against every archived 2026 bulletin
that carries a Readings line and matched the parish's own choice 9 times out of 9,
including 7/19 where a saint's readings competed with the resurrectional pair.

Scripture references are converted from orthocal's `15.1-11` style to the house
`15:1-11` style.

### Hymns

Hymns are typed or pasted in by hand, under whichever commemoration they belong to in
Section 6. Any commemoration can carry any number of hymns, each with its own label
line and verses (one per line). There is also a standalone pair at the bottom of
Section 6 for a hymn tied to no commemoration, which renders last and persists across
date changes.

Automatic hymnography was investigated and rejected. livesofthesaintscalendar.com has
an API with a `hymnography` endpoint, but measured against this parish's own 2026
bulletins it returned any saint at all on only 7 of 22 dates, and on those 7 the saint
was almost never the one the bulletin was about (asking for 2026-08-09, Herman of
Alaska, yields Apostle Matthias). Its whole database is 139 saints, none of which carry
an `iconUrl`, and Herman of Alaska himself has empty hymnography fields. Not worth
wiring.

### What this does not include

Per-saint OCA hyperlinks. The OCA numeric IDs live only on oca.org, which blocks
cross-origin browser requests.

Automatic hymn lookup and saint icons, for the reasons above.

The saint write-ups are orthocal's text, not the OCA Lives of the Saints text.
They are shorter and occasionally differ on detail (dates of birth, for example).
This was a deliberate choice.

## Configuration

Standing content lives in the `PARISH` object at the top of the `<script>` block:
church name, troparion, clergy contact, address, service times, and
`confCatAnchor`.

`hoursNote` and `confCatNote` are the two standing footnotes under the schedule, each
with its own checkbox in Section 3. The Hours note renders above the catechism note.

`confCatAnchor` is a Saturday known to be **catechism**. The confession/catechism
alternation for every other Saturday is derived from it. If you use "skip and push
forward" and want the shift to stick for later weeks, move `confCatAnchor` forward
by 7 days.

## Output

One model, two independent renderers, so the two views cannot drift:

- **Markdown** for the Obsidian vault file. The suggested filename is shown above
  the output with its own copy button.
- **HTML** for anything that takes markup.

"Copy for Realm" puts rich HTML and plain Markdown on the clipboard together, so
Realm's editor receives formatting while a plain-text target still gets something
sensible.

House style is enforced by the templates rather than by anyone remembering it:
no em dashes in generated text, no bold on schedule sub-bullets, tab-indented
nesting, blockquote poetry in the footer.

## Panel layout

The two decisions the panels separate:

- **Section 2 (Commemorations)** chooses what appears in the schedule and which
  commemoration names the title. Selection, ordering, and name editing only.
- **Section 6 (Write-ups & hymns)** chooses what appears in the body. It is
  deliberately independent: a write-up can be included for a commemoration left off
  the schedule, and a scheduled commemoration needs no write-up.

Renaming or reordering in Section 2 is reflected in Section 6 immediately.

## The Commemorations section

The body section is headed simply "Commemorations" and every entry is treated alike:
each commemoration that has a write-up or a hymn gets its own bold name line, with its
hymns and paragraphs beneath it. No commemoration owns the section, so nothing can end
up reading as though it belonged to a different saint. Select nothing in Section 6 and
the whole section is omitted.

The commemoration named in Section 2 drives only the title and the filename.

## Upcoming dates

Section 4 seeds itself from the calendar with Sundays plus vigil-rank and greater
feasts for the next six weeks, then gets out of the way. Every row's date text, service
time, description, and sub-points are editable, rows can be removed, and `+ Add date`
enters one by hand with its own date picker.

Changing the bulletin date rebuilds the derived rows and discards edits to them.
Rows you added by hand are kept, including when orthocal is unreachable.

A row with no service time renders italic and unbolded rather than bold. It is on the
list because the day matters, not because there is a service, and the styling keeps
anyone from reading it as one. Filling in a time makes the line bold.

## Editing after the fact

The app produces a starting point, not a final draft. Commemoration names,
the week description, and the principal-commemoration heading are all editable
in place, because orthocal's names carry their own casing and year suffixes
("Hieromartyr Irenaeus, bishop of Lyons (202)") and the parish does not always
use the calendar's own naming for a week.
