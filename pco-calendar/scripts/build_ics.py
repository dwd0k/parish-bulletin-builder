#!/usr/bin/env python3
"""Build two iCal files for import into Planning Center Calendar.

    python3 scripts/build_ics.py 2026-11-13                 one date
    python3 scripts/build_ics.py 2026-11-01 2026-11-30      inclusive range

Writes out/fasting_<start>_<end>.ics (one all-day event per fast day and per
fast-free day; ordinary "No Fast" days are skipped) and out/saints_<start>_<end>.ics
(one all-day event per day with its commemorations, readings and Lives excerpts).
Planning Center applies one set of tags per import, so each file is imported
separately with its own tag.

Fasting comes from orthocal.info (OCA / Slavic usage, Gregorian calendar). Saints
come from oca.org through the parish bulletin builder's code and cache
(scripts/oca_export.mjs), so the calendar matches the bulletin. Wording lives in the
fast_event and saints_event functions; change it there.
"""
import datetime as dt
import json
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

API = "https://orthocal.info/api/gregorian/{y}/{m}/{d}/"
UA = "pco-calendar (+https://github.com/tg-dd/parish-bulletin-builder)"
OUT = Path(__file__).resolve().parent.parent / "out"


def fetch_day(day):
    req = urllib.request.Request(API.format(y=day.year, m=day.month, d=day.day), headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.load(resp)


def join_words(items):
    items = list(items)
    if len(items) <= 1:
        return "".join(items)
    return ", ".join(items[:-1]) + " and " + items[-1]


def fast_event(day, data):
    """(summary, description) for a fast day or a fast-free day, or None on an
    ordinary "No Fast" day."""
    if data["fast_exception_desc"] == "Fast Free":
        # Fast-free periods (Nativity to Theophany Eve, Bright Week, etc.); orthocal
        # marks these days and not ordinary non-fasting days.
        return "Fast-Free", "Fast-free period: no fasting, including on Wednesdays and Fridays."
    if data["fast_level_desc"] == "No Fast":
        return None
    kind = data["fast_level_desc"]                    # Fast, Nativity Fast, Lenten Fast...
    exception = data["fast_exception_desc"]           # "Fish, Wine and Oil are Allowed", "Strict Fast", ""
    abstain = data["fast_abstentions"]
    allowed = [f for f in ("fish", "wine", "oil") if f not in abstain]

    # First day of a fast: orthocal lists "Begin Nativity Fast" among the saints
    # (2026-11-15) or the feasts; check both.
    listed = (data.get("feasts") or []) + (data.get("saints") or [])
    begins = next((f[len("Begin "):] for f in listed if f.startswith("Begin ")), None)

    if begins:
        if exception == "Strict Fast":
            summary = f"{begins} Begins: strict fast"
        elif allowed:
            summary = f"{begins} Begins: " + join_words(allowed).replace(" and ", " & ").capitalize()
        else:
            summary = f"{begins} Begins"
    elif exception == "Strict Fast":
        summary = f"{kind}: strict fast"
    elif allowed:
        summary = f"{kind}: " + join_words(allowed).replace(" and ", " & ")
    else:
        summary = kind   # no wine or oil is the standard fast, so no suffix

    lines = []
    if abstain:
        lines.append(f"Abstain from {join_words(abstain)}.")
    if allowed:
        lines.append(f"{join_words(allowed).capitalize()} {'is' if len(allowed) == 1 else 'are'} allowed.")
    if exception == "Strict Fast":
        lines.append("Strict fast.")
    return summary, "\n".join(lines)


SUNDAY_TITLE_MAX = 100


GOSPELS = ("Matthew", "Mark", "Luke", "John")
EPISTLES = ("Acts", "Romans", "1 Corinthians", "2 Corinthians", "Galatians", "Ephesians",
            "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians", "1 Timothy",
            "2 Timothy", "Titus", "Philemon", "Hebrews", "James", "1 Peter", "2 Peter",
            "1 John", "2 John", "3 John", "Jude")


def reading_kind(ref):
    if ref.startswith(GOSPELS):
        return "Gospel"
    if ref.startswith(EPISTLES):
        return "Epistle"
    return "Reading"


SMALL_WORDS = {"a", "an", "and", "at", "by", "for", "in", "of", "on", "our", "the", "to", "with"}


def title_name(name, prefix):
    """A commemoration name as it appears in an event title.

    OCA's daily readings page writes some feasts in capitals ("SYNAXIS OF THE
    ARCHANGEL MICHAEL ..."); those get title case. A name of the form "Feast: list"
    keeps only the part before the colon when the whole title would pass
    SUNDAY_TITLE_MAX. The description's list always shows the full name.
    """
    def title_case(part):
        if not part.isupper():
            return part
        words = part.lower().split(" ")
        return " ".join(w if (i and w in SMALL_WORDS) else w[:1].upper() + w[1:]
                        for i, w in enumerate(words))

    # The capitals are often only the part before a colon, followed by a list.
    name = ": ".join(title_case(p) for p in name.split(": "))
    if len(prefix + name) > SUNDAY_TITLE_MAX and ": " in name:
        name = name.split(": ")[0]
    return name


def saints_event(rec):
    """(summary, description_html) for one day of the OCA export (oca_export.mjs).

    Description (shown in Church Center): every OCA commemoration in OCA order, the
    Liturgy readings, a 500-character excerpt of the Life of each commemoration
    selected in the bulletin builder (its first three by default), and a link to
    OCA's Lives page for the day.

    On import Planning Center copies the description's plain text into the event's
    Summary with no length check (seen 2026-10-20: 3,870 characters against the
    form's 512). Planning Center's own iCal feed exports that Summary. The Notes field
    is internal and no iCal property fills it (COMMENT was tried).
    """
    commems = rec.get("commems") or []
    lead = []   # OCA's feasts first, then the commemorations, without repeats
    for name in (rec.get("feasts") or []) + [c["name"] for c in commems]:
        if name not in lead:
            lead.append(name)
    summary = title_name(lead[0], "") if lead else "Saints of the day"
    if rec.get("dow") == 0 and rec.get("sundayTitle"):
        # Sundays: OCA's Sunday title ("20th Sunday after Pentecost"), then up to two
        # names separated by " • " (names often contain commas). The second is dropped
        # when it would push the title past SUNDAY_TITLE_MAX.
        summary = rec["sundayTitle"]
        for i, name in enumerate(lead[:2]):
            sep = ": " if i == 0 else " • "
            candidate = summary + sep + title_name(name, summary + sep)
            if i > 0 and len(candidate) > SUNDAY_TITLE_MAX:
                break
            summary = candidate

    # The layout mirrors an event edited by hand in Planning Center on
    # 2026-10-22: <h1> headings (the editor's heading style) with <div> bodies, which
    # is how that editor stores them. Links are bracketed with only the words linked.
    # OCA URLs hold no commas or semicolons, so they go in unescaped.
    def link(url, words):
        return f'[<a href="{url}">{words}</a>]'

    html = []
    if commems:
        items = [esc(f"- {c['name']}") for c in commems] + [link(rec["livesUrl"], "read their lives")]
        html.append("<h1>Commemorated Today</h1><div>" + "<br>".join(items) + "</div>")
    lines = []
    for row in rec.get("lectionary") or []:
        label = f" ({row['label']})" if row.get("label") else ""
        lines += [esc(f"- {reading_kind(ref)}{label}: {ref}") for ref in row.get("refs") or []]
    if lines:
        lines.append(link(rec["readingsUrl"], "today's readings"))
        html.append("<h1>Readings</h1><div>" + "<br>".join(lines) + "</div>")
    lives = [c for c in commems if c.get("selected") and c.get("lives")]
    if lives:
        html.append("<h1>+ + +</h1>")
    for c in lives:
        # Each selected commemoration: icon, name, excerpt ending in "[read more]"
        # linked to its own Life on oca.org.
        if c.get("iconLg"):
            # OCA's icon, shown in Church Center only: Planning Center's iCal feed
            # exports the plain-text Summary, so subscribers never get the image.
            # The importer turns the <img> into the editor's centered image block.
            # The leading <br> is a blank line above each icon.
            html.append(f'<div><br><img src="{c["iconLg"]}" alt=""></div>')
        paras = [" ".join(p.split()) for p in c["lives"]]
        paras = [esc(p) for p in truncate_paragraphs([p for p in paras if p], STORY_MAX, tail="")]
        if c.get("lifeUrl") and paras:
            paras[-1] += " " + link(c["lifeUrl"], "read more")
        html.append(f"<h1>{esc(c['name'])}</h1><div>" + "<br><br>".join(paras) + "</div>")

    return summary, "".join(html)


STORY_MAX = 500   # characters of each Life shown before " [...]"


def truncate_paragraphs(paras, limit, tail=" [...]"):
    """Keep whole paragraphs while they fit in limit characters of text; cut the one
    that overflows at the last whole word and end it with tail. Paragraph breaks do
    not count toward the limit."""
    out, used = [], 0
    for para in paras:
        if used + len(para) <= limit:
            out.append(para)
            used += len(para)
            continue
        cut = para[: limit - used]
        if " " in cut:
            cut = cut[: cut.rindex(" ")]
        cut = cut.rstrip(" ,;:")
        if cut:
            out.append(cut + tail)
        elif out:
            out[-1] += tail
        break
    return out


def ics_escape(text):
    return text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def esc(text):
    """Text for a DESCRIPTION that Planning Center's importer will keep intact.

    The importer treats DESCRIPTION as HTML, ignores X-ALT-DESC, and does not decode
    RFC 5545 escapes ("\\," and "\\n" show literally). A plain comma is re-escaped to
    "\\," on import. What survives (tested 2026-10-20) is a numeric HTML reference
    without its trailing semicolon, since the semicolon would itself be escaped:
    "&#44" for a comma, "&#59" for a semicolon.
    """
    refs = {"&": "&#38", "<": "&#60", ">": "&#62", ",": "&#44", ";": "&#59"}
    # orthocal data carries stray zero-width spaces (seen on 2026-11-21 readings).
    text = text.replace("​", "").replace("﻿", "").replace("\n", " ")
    parts = []
    for i, ch in enumerate(text):
        if ch in refs:
            parts.append(refs[ch])
            # A digit right after "&#44" would be read as part of the number.
            if i + 1 < len(text) and text[i + 1].isdigit():
                parts.append("<wbr>")
        else:
            parts.append(ch)
    return "".join(parts)


def text_html(text):
    """Plain text with line breaks -> DESCRIPTION HTML (<br> per line)."""
    return "<br>".join(esc(line) for line in text.split("\n"))


def fold(line):
    """RFC 5545 folding: lines of at most 75 octets, continuations start with a space.
    An escape sequence such as \\n is never split across a fold."""
    units, i = [], 0
    while i < len(line):
        n = 2 if line[i] == "\\" and i + 1 < len(line) else 1
        units.append(line[i:i + n])
        i += n
    out, cur = [], b""
    for ch in units:
        b = ch.encode("utf-8")
        if len(cur) + len(b) > (75 if not out else 74):
            out.append(cur.decode("utf-8"))
            cur = b""
        cur += b
    out.append(cur.decode("utf-8"))
    return "\r\n ".join(out)


def cap_after_colon(title):
    """Capitalize the first letter after each ": " in a title."""
    return re.sub(r": ([a-z])", lambda m: ": " + m.group(1).upper(), title)


# Planning Center's importer refuses an event whose UID it has imported before, even
# after that import was deleted (seen 2026-10-22: every saints event refused as a
# "duplicate" of a deleted import). Bump this to re-import a replacement layout.
SAINTS_UID_VERSION = "v2"


def vevent(day, kind, summary, description_html, stamp):
    nxt = day + dt.timedelta(days=1)
    props = [
        "BEGIN:VEVENT",
        f"UID:{day.isoformat()}-{kind}@pco-calendar",
        f"DTSTAMP:{stamp}",
        f"DTSTART;VALUE=DATE:{day:%Y%m%d}",
        f"DTEND;VALUE=DATE:{nxt:%Y%m%d}",
        f"SUMMARY:{ics_escape(cap_after_colon(summary))}",
        f"DESCRIPTION:{description_html}",
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
    ]
    return [fold(p) for p in props]


def calendar(name, events):
    head = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//pco-calendar//orthocal import//EN",
            "CALSCALE:GREGORIAN", f"X-WR-CALNAME:{ics_escape(name)}"]
    return "\r\n".join(head + events + ["END:VCALENDAR"]) + "\r\n"


def main(argv):
    if len(argv) not in (2, 3):
        sys.exit(__doc__)
    start = dt.date.fromisoformat(argv[1])
    end = dt.date.fromisoformat(argv[2]) if len(argv) == 3 else start
    if end < start:
        sys.exit("end date is before start date")
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    OUT.mkdir(exist_ok=True)
    tag = f"{start.isoformat()}_{end.isoformat()}"

    # Saints come from oca.org through the bulletin builder's code and cache.
    oca_path = OUT / f"oca_{tag}.json"
    run = subprocess.run(["node", str(Path(__file__).resolve().parent / "oca_export.mjs"),
                          start.isoformat(), end.isoformat(), str(oca_path)])
    if run.returncode not in (0, 2):
        sys.exit("OCA export failed; nothing written")
    oca = {r["date"]: r for r in json.loads(oca_path.read_text(encoding="utf-8"))}

    fasts, saints, skipped, missing = [], [], [], []
    day = start
    total = (end - start).days + 1
    for i in range(total):
        data = fetch_day(day)
        fe = fast_event(day, data)
        if fe:
            fasts += vevent(day, "fast", fe[0], text_html(fe[1]), stamp)
        else:
            skipped.append(day.isoformat())
        rec = oca.get(day.isoformat())
        if rec and rec.get("cached"):
            saints += vevent(day, f"saints-{SAINTS_UID_VERSION}", *saints_event(rec), stamp)
        else:
            missing.append(day.isoformat())
        print(f"\rorthocal fasting {i + 1}/{total} days", end="", file=sys.stderr, flush=True)
        day += dt.timedelta(days=1)
        if i + 1 < total:
            time.sleep(1)   # be polite to orthocal.info
    print(file=sys.stderr)

    fast_path = OUT / f"fasting_{tag}.ics"
    saints_path = OUT / f"saints_{tag}.ics"
    fast_path.write_text(calendar("Fasting", fasts), encoding="utf-8")
    saints_path.write_text(calendar("Daily Saints & Readings", saints), encoding="utf-8")
    print(f"{fast_path}  ({fasts.count('BEGIN:VEVENT')} events)")
    print(f"{saints_path}  ({saints.count('BEGIN:VEVENT')} events)")
    if skipped:
        print(f"no-fast days skipped: {len(skipped)}")
    if missing:
        print(f"NO SAINTS EVENT (OCA data missing) for: {', '.join(missing)}")


if __name__ == "__main__":
    main(sys.argv)
