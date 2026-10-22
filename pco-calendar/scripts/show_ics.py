#!/usr/bin/env python3
"""Print an .ics file's events in readable form, for checking a build before import.

    python3 scripts/show_ics.py out/saints_2026-11-30_2026-11-30.ics

Unfolds lines, turns <br> into line breaks and &#44/&#59 back into punctuation, and
reports the character length of each COMMENT (Planning Center's Notes is 512 max).
"""
import re
import sys


def main(path):
    raw = open(path, encoding="utf-8", newline="").read().replace("\r\n ", "").replace("\r\n", "\n")
    for line in raw.split("\n"):
        key, _, val = line.partition(":")
        if key == "SUMMARY":
            print("\n=== " + val.replace("\\,", ",").replace("\\;", ";"))
        elif key == "DESCRIPTION":
            text = val.replace("<br>", "\n").replace("<wbr>", "")
            text = text.replace("&#44", ",").replace("&#59", ";").replace("&#38", "&")
            text = text.replace("&#60", "<").replace("&#62", ">")
            print(re.sub(r"</?(b|i|em|strong)>", "", text))
        elif key == "COMMENT":
            notes = val.replace("\\,", ",").replace("\\;", ";").replace("\\n", "\n").replace("\\\\", "\\")
            print(f"\n--- COMMENT / Notes ({len(notes)} characters):\n{notes}")


if __name__ == "__main__":
    main(sys.argv[1])
