# pco-calendar

Builds Planning Center Calendar events for an Orthodox parish: one all-day **saints**
event per day from oca.org, and one **fasting** event per fast or fast-free day from
orthocal.info. It writes them as `.ics` files that an organization administrator
imports in Calendar; Planning Center's API cannot create events, so import is the only
way in.

## Using this

It needs Python 3 and Node 22 or later, and no installs. The saints come through the
bulletin builder's OCA scraper (`../lib/oca.mjs`, called by `scripts/oca_export.mjs`),
so they match the bulletin: which saints get a write-up follows the selections on the
bulletin builder's calendar. No Planning Center credentials are needed to build. From
this folder:

```bash
python3 scripts/build_ics.py 2027-02-01 2027-04-30
```

It shows progress and ends by printing the two files it wrote,
`out/fasting_<start>_<end>.ics` and `out/saints_<start>_<end>.ics`. A day it could not
get from oca.org is listed after "NO SAINTS EVENT"; run it again a minute later.
`python3 scripts/show_ics.py out/<file>.ics` prints a file readably before you import
it.

Import each file on its own (Events, gear icon, **Import events**), because the tag
chosen there applies to every event in the file:

| File | Tag | Visibility |
|---|---|---|
| `out/fasting_<dates>.ics` | Fasting Days | Published |
| `out/saints_<dates>.ics` | Daily Saints & Readings | Published |

Behaviors of Planning Center's importer that shape this code:

- **A whole import can be deleted within 48 hours** of uploading it. After that, events
  are deleted one at a time.
- **It never imports the same event twice, and remembers events even after their import
  is deleted.** Build each date range once. To replace saints events with a new layout,
  delete their import and raise `SAINTS_UID_VERSION` in `scripts/build_ics.py` before
  rebuilding.
- **Build about three months at a time.** A year of saints events would push Planning
  Center's iCal feed toward the size Google Calendar reportedly stops loading (about
  1 MB).

The Calendar API scripts below (`probe.sh`, `pco_get.sh`) are read-only and need a
Planning Center Personal Access Token stored in the macOS keychain with
`scripts/store-secrets.sh`. Building and importing do not use them.

The token is scoped by agreement to Calendar only: call `/calendar/v2/...` and nothing else (no People, Services, Groups, Giving).

- `docs/api-overview.md`: conventions (auth, versioning, paging, rate limits, webhooks) and what the Calendar API can and cannot write.
- `docs/calendar-api-map.md`: every Calendar resource, attribute, path and query option. Generated; do not hand-edit.
- `spec/`: the Calendar OpenAPI spec the map is generated from.
- `scripts/probe.sh`: confirms the stored token works (read-only).
- `scripts/with-pco.sh`: loads the token from the keychain into a command's environment.
- `scripts/store-secrets.sh`: stores or replaces the token (`--list` shows what is stored).

## Check the token

```bash
cd /Users/daniel/Code/parish-bulletin-builder/pco-calendar && ./scripts/with-pco.sh ./scripts/probe.sh
```

Prints who the token authenticates as, the rate-limit headers, and how many events it can see. Last run 2026-10-20: authenticated, 100 requests per 20 seconds, 7 events visible.

## Build fasting and saints iCal files

```bash
cd /Users/daniel/Code/parish-bulletin-builder/pco-calendar && python3 scripts/build_ics.py 2026-11-13
```

Check a file before importing with `python3 scripts/show_ics.py out/<file>.ics` (prints each event readably). Pass a second date for a range (`2026-11-01 2026-11-30`). Writes `out/fasting_<start>_<end>.ics` (fast days and fast-free days; ordinary "No Fast" days skipped) and `out/saints_<start>_<end>.ics` (every day: a "Commemorated Today" heading with every OCA commemoration and a [read their lives] link to OCA's Lives page for the day; a "Readings" heading with the Liturgy Epistle and Gospel and a [today's readings] link; a "+ + +" divider; then for each selected commemoration a blank line, its OCA icon, its name as a heading, and a 500-character excerpt ending in a [read more] link to its own Life). The icons are `<img>` tags pointing at images.oca.org inside the description, so they show in Church Center only; Planning Center's iCal feed exports the plain-text Summary, so subscribers never receive them. Planning Center's importer ignores the iCal IMAGE property (tested 2026-10-22), and ATTACH is not used so nothing is pushed to subscribers.

Fasting comes from orthocal.info. Saints come from oca.org through the bulletin builder this folder lives in: `scripts/oca_export.mjs` uses the repo's OCA code (`lib/`) and shares its `data/` cache, fetching any uncached days, so the calendar shows the same commemorations, in the same order, as the bulletin. A day's Lives excerpts are the commemorations selected in the bulletin's calendar (its first three unless changed there); renamed feasts carry over too. The API cannot create events, so the files are imported by an organization administrator in the Calendar UI: Events, gear icon, Import events. Each import applies one owner, one Church Center visibility and one tag set to every event in the file, so import the two files separately (tags "Fasting Days" and "Daily Saints & Readings"). An import can be deleted within 48 hours. Imported events are ordinary editable events with no link back to the source. Re-importing a date that already has an event from an earlier import is skipped as a duplicate, so delete the earlier import (or event) first. The importer also refuses an event whose UID it has imported before even after that import was deleted, so a replacement saints layout needs a new `SAINTS_UID_VERSION` in `scripts/build_ics.py` (v2 since 2026-10-22). Fasting events keep their UIDs; they are imported once and not replaced.

The description in the files looks odd on purpose: commas are written `&#44`, semicolons `&#59`, line breaks `<br>`. Planning Center's importer re-escapes plain commas and semicolons (they show as `\,` in Calendar) and ignores the iCal escapes and the HTML alternative description; this is the format that came through clean in a test import on 2026-10-20. The reasoning is in `esc` in `scripts/build_ics.py`.

The importer also copies the description's plain text into the event's Summary with no length check, so a saints event's Summary runs past the 512 characters the Settings form allows. Planning Center's own iCal feed exports that Summary. The oversized Summary cannot be edited in the form until it is trimmed, but every other field on the event still saves (checked 2026-10-20). Notes is an internal field that no iCal property fills.

## Refresh the spec and the map

```bash
cd /Users/daniel/Code/parish-bulletin-builder/pco-calendar && V=2026-06-22 && curl -sS -A "pco-calendar (+https://github.com/tg-dd/parish-bulletin-builder)" -o spec/calendar-openapi-$V.json https://api.planningcenteronline.com/calendar/v2/open_api/$V && python3 scripts/map_openapi.py spec/calendar-openapi-$V.json > docs/calendar-api-map.md
```

Newer versions are listed at https://api.planningcenteronline.com/docs/apps/calendar.
