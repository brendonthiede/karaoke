#!/usr/bin/env python3
"""Write the backing-track list for each iSing arrangement, for scripts/track.js to play.

    python3 tools/ising2audio.py list  [--db PATH] [--audio DIR]
    python3 tools/ising2audio.py write [--db PATH] [--audio DIR] [NAME ...]

list     every arrangement, the chart it belongs to, and whether its audio is all there
write    audio/tracks/<Chart>.json for each arrangement whose audio is all there
         NAME ...   only these charts (the first column of `list`)
--audio  the folder of plain .ogg files, one sub-folder per song as iSing names them
         (Songs.directory); default is audio/ in the repo (git-ignored, never served
         from the public site)
--db     as tools/ising2cho.py

A track is every audio file of the arrangement with the second it starts at. States
play end to end (States.duration, seconds); each of a State's Regions starts at the
State's start plus Regions.offset, usually a little before it, and rings on past the
State's end over the next one. Nothing is cut or faded: overlapping files are summed.

Self-check: every file a track names must exist. An arrangement with one missing is
reported and not written.
"""
import json
import os
import sqlite3
import sys

from ising2cho import ROOT, Db, find_db, key_name, published, status

STEMS = {1: "band", 2: "guitar", 3: "vocal"}


def track(db, arr):
    """-> (the track as a dict, [problem, ...])."""
    q = db.q
    (directory,), = q("select directory from Songs where id = ?", arr["song"])
    (tempo,), = q("select tempoChange from Arrangements where id = ?", arr["id"])
    start = q("select id from States where idSong = ? and name = 'Start'", arr["song"])
    cur = start[0][0] if start else None
    t, clips, sections, problems = 0.0, [], [], []
    for sec, name, custom, vocals in q(
            "select a.idSection, s.name, a.name, a.playVocals from ArrangementSections a"
            " join Sections s on s.id = a.idSection where a.idArrangement = ? order by a.sequence", arr["id"]):
        states = [r[0] for r in q(
            "select state from Transitions where fromState = ? and toSection = ? order by sequence", cur, sec)]
        if not states:      # the same fallback as ising2cho.py
            problems.append(f"no recorded way into '{name}' from the section before it")
            states = [r[0] for r in q(
                "select state from Transitions where toSection = ? group by state order by count(*) desc limit 1", sec)]
        for st in states:
            (duration, acoustic), = q("select duration, levelAcoustic from States where id = ?", st)
            for kind, filename, offset in q(
                    "select type, filename, offset from Regions where idState = ? order by type, id", st):
                if kind not in STEMS:
                    problems.append(f"'{filename}' has region type {kind}, not band, guitar or vocal")
                    continue
                if kind == 3 and not vocals:
                    continue
                clip = {"file": filename, "at": t + offset, "stem": STEMS[kind]}
                if kind == 2 and acoustic != 1:
                    clip["gain"] = round(acoustic, 4)   # States.levelAcoustic, read as the guitar's level
                clips.append(clip)
            cur = st
            if st == states[-1]:
                sections.append({"name": (custom or name).strip(), "at": t})
            t += max(duration, 0)
    lead = max([0.0] + [-c["at"] for c in clips])   # a pickup before the first downbeat
    for item in clips + sections:
        item["at"] = round(item["at"] + lead, 4)
    return {
        "title": arr["title"], "arrangement": arr["name"], "dir": directory,
        "recordedKey": arr["key"], "pitch": arr["pitch"], "tempo": tempo,
        # The key the chart was written in: the player shifts from here to the key picked on the chart.
        "chartKey": key_name(arr["key"], arr["pitch"] - arr["capo"]),
        "length": round(t + lead, 4), "sections": sections, "clips": clips,
    }, problems


def main(argv):
    if not argv or argv[0] not in ("list", "write"):
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]
    opt = {"--db": None, "--audio": os.path.join(ROOT, "audio")}
    only = []
    while args:
        a = args.pop(0)
        if a in opt:
            opt[a] = args.pop(0)
        else:
            only.append(a)
    audio = opt["--audio"]
    if not os.path.isdir(audio):
        sys.exit(f"no audio folder at {audio}; pass --audio DIR")
    db = Db(opt["--db"] or find_db())
    # A copy in memory with the two indexes the walk needs: minutes become seconds.
    mem = sqlite3.connect(":memory:")
    db.c.backup(mem)
    mem.execute("create index t on Transitions(fromState, toSection)")
    mem.execute("create index r on Regions(idState)")
    db.c = mem
    ccli, names = published(os.path.join(ROOT, "tabs"))
    flat = {n.replace("-", "").lower(): n for n in names}

    # Which chart each arrangement plays under. A chart of the arrangement's own name wins
    # over one found by CCLI number, which may be a different arrangement of the song.
    arrs = db.arrangements(True)
    own = {a["id"]: flat.get(a["file"].replace("-", "").lower()) for a in arrs}
    rows, taken = [], set()
    for by_name in (True, False):
        for arr in arrs:
            if bool(own[arr["id"]]) != by_name:
                continue
            st = status(arr, ccli, names)
            chart = own[arr["id"]] or (st[len("published as "):] if st else arr["file"])
            if chart in taken:
                chart = arr["file"]
            if chart in taken:
                print(f"{arr['file']}: skipped, another arrangement already plays under that name")
                continue
            taken.add(chart)
            rows.append((chart, arr, chart in names))
    rows.sort(key=lambda r: r[0].lower())
    unknown = set(only) - {r[0] for r in rows}
    if unknown:
        sys.exit(f"no such chart: {', '.join(sorted(unknown))} (see `list`)")

    out = os.path.join(audio, "tracks")
    if cmd == "write":
        os.makedirs(out, exist_ok=True)
    wrote = bad = 0
    for chart, arr, has_chart in rows:
        if only and chart not in only:
            continue
        data, problems = track(db, arr)
        missing = sorted({c["file"] for c in data["clips"]
                          if not os.path.isfile(os.path.join(audio, data["dir"], c["file"]))})
        if not data["clips"]:
            problems.append("no audio in the database")
        if missing:
            problems.append(f"{len(missing)} of {len({c['file'] for c in data['clips']})} files missing from "
                            f"{data['dir']}/: {', '.join(missing[:4])}{' …' if len(missing) > 4 else ''}")
        ok = not missing and data["clips"]
        bad += not ok
        m, s = divmod(int(data["length"]), 60)
        print(f"{chart:<45} {data['chartKey'] or '?':<4} {m}:{s:02}  {len(data['clips']):>3} files  "
              f"{'' if has_chart else 'no chart  '}{'ok' if ok else 'NOT PLAYABLE'}")
        for p in problems:
            print("    " + p)
        if cmd == "write" and ok:
            with open(os.path.join(out, chart + ".json"), "w", encoding="utf-8") as fh:
                json.dump(data, fh, separators=(",", ":"))
            wrote += 1
    if cmd == "write":
        print(f"\nwrote {wrote} tracks to {out}; every file they name exists" + (f"; {bad} not playable" if bad else ""))
    else:
        print(f"\n{len(rows)} arrangements, {bad} not playable")


if __name__ == "__main__":
    main(sys.argv[1:])
