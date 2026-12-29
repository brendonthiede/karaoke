#!/usr/bin/env python3
"""Write .cho charts straight from the iSing Worship database (client.db).

    python3 tools/ising2cho.py list   [--db PATH] [--all]
    python3 tools/ising2cho.py export [--db PATH] [--all] [--out DIR] [--index] [--force] [NAME ...]

list     every arrangement, the file it would become, and whether it is published
export   write tabs/<Name>.cho for each arrangement that is not published yet
         NAME ...   only these (the Name column of `list`); implies --force for them
         --out DIR  write somewhere other than tabs/
         --index    also add a row per new chart to <tbody id="worship"> in index.html, in A-Z order
         --force    overwrite charts that already exist (they may be hand-edited!)
--all    include downloaded songs that have no arrangement of yours
--db     client.db; default is %APPDATA%/iSingWorship/client.db found under /mnt/c/Users,
         else the copy kept at tmp/ising/client.db (git-ignored; never commit it)

How iSing stores a song: Pages.lyrics holds the slide text with chords inline as
[%7sus/%2], where %1..%C is A, Bb, B, C ... Ab in the song's recorded key. An
arrangement is an ordered list of sections; which recorded State (and so which
slides) a section plays depends on the State before it, through Transitions.
Arrangements.pitchChange is the semitone shift the arrangement plays at, so the
chart is written in that key.

Self-check: every chord on the slides must reach the chart, in order. The run
fails if one goes missing. Chords iSing drew mid-syllable are moved to a syllable
start and each move is printed, so a human can spot-check those lines.
"""
import difflib
import glob
import html
import os
import re
import sqlite3
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
FLAT_KEYS = {"F", "Bb", "Eb", "Ab", "Db", "Gb", "Cb", "Dm", "Gm", "Cm", "Fm", "Bbm", "Ebm", "Abm"}
INDEX = {n: i for names in (SHARPS, FLATS) for i, n in enumerate(names)}
# Same grammar as CHORD in scripts/song.js.
CHORD = re.compile(r"^\(?[A-G][#b]?(?:m|maj|min|dim|aug|sus|add|\d|\+)*(?:/[A-G][#b]?)?\)?$")
# iSing's Theme fact -> the theme names index.html already uses.
THEMES = {
    "Praise & Worship": "Praise", "Call to Worship": "Praise", "Thankfulness": "Thanksgiving",
    "God's Attributes": "Majesty", "Forgiveness": "Forgiveness", "Grace & Mercy": "Forgiveness",
    "Grace": "Forgiveness", "Faith": "Trust", "Trust": "Trust", "Commitment": "Surrender",
    "God's Love": "Love", "Love": "Love", "Hope": "Hope",
}
THEME_ORDER = ["Praise", "Thanksgiving", "Majesty", "Forgiveness", "Faithfulness", "Trust",
               "Surrender", "Presence", "Love", "Hope"]
VOWELS = set("aeiouyAEIOUY")


def find_db():
    hits = glob.glob("/mnt/c/Users/*/AppData/Roaming/iSingWorship/client.db")
    hits += glob.glob(os.path.expanduser("~/AppData/Roaming/iSingWorship/client.db"))
    hits += glob.glob(os.path.join(ROOT, "tmp", "ising", "client.db"))   # the kept copy
    if not hits:
        sys.exit("client.db not found; pass --db PATH")
    return hits[0]


def key_name(key, steps):
    """'Eb' + 3 -> 'Gb', spelled the way the key picker in song.js spells it."""
    m = re.match(r"^([A-G][#b]?)(m?)$", key.strip())
    if not m:
        return None
    i = (INDEX[m.group(1)] + steps) % 12
    return (FLATS[i] if FLATS[i] + m.group(2) in FLAT_KEYS else SHARPS[i]) + m.group(2)


def pascal(text):
    words = re.findall(r"[A-Za-z0-9']+", text.replace(",", ""))
    return "".join(w.replace("'", "")[:1].upper() + w.replace("'", "")[1:] for w in words)


def file_name(title):
    """'Amazing Grace (My Chains Are Gone)' -> 'AmazingGrace-MyChainsAreGone'."""
    m = re.match(r"^(.*?)\s*\((.*)\)\s*$", title)
    return pascal(m.group(1)) + "-" + pascal(m.group(2)) if m else pascal(title)


class Chart:
    def __init__(self, steps, flats):
        self.steps, self.flats = steps, flats
        self.source = []     # every chord on the slides, transposed, in order
        self.notes = []      # moved chords and anything else worth a look

    def note(self, n):
        return (FLATS if self.flats else SHARPS)[(int(n, 16) + 8 + self.steps) % 12]

    def chords(self, raw, where):
        """'%7sus4   %7' -> ['Ebsus4', 'Eb'];  '(x4)' -> ['(x4)']."""
        out = []
        for tok in raw.split():
            if not re.search(r"%[1-9A-Ca-c]", tok):
                if CHORD.match(tok):              # a few slides spell the chord out: [D#m]
                    names = FLATS if self.flats else SHARPS
                    tok = re.sub(r"[A-G][#b]?", lambda m: names[(INDEX[m.group(0)] + self.steps) % 12], tok)
                    self.source.append(tok)
                out.append(tok)
                continue
            c = re.sub(r"%([1-9A-Ca-c])", lambda m: self.note(m.group(1)), tok)
            c = c.replace("Maj", "maj").replace("Sus", "sus").replace("%0", "b")   # m7%05 is m7b5
            c = re.sub(r"/([a-g])", lambda m: "/" + m.group(1).upper(), c)
            if re.search(r"\(no3(rd)?\)", c):
                fixed = re.sub(r"\(no3(rd)?\)", "5", c)
                self.notes.append(f"{where}: iSing writes {c}, charted as {fixed}")
                c = fixed
            if "(4)" in c:
                self.notes.append(f"{where}: iSing writes {c}, charted as {c.replace('(4)', 'add4')}")
                c = c.replace("(4)", "add4")
            if not CHORD.match(c):
                self.notes.append(f"{where}: [{c}] is not a chord song.js knows")
            out.append(c)
            self.source.append(c)
        return out

    def line(self, raw, where):
        """One slide line -> one .cho line."""
        raw = raw.strip()
        if not raw.strip("| "):                  # blank, or a '|      |' spacer slide
            return None
        parts = re.split(r"\[([^\]]*)\]", raw)   # text, chord, text, chord, ... text
        if not "".join(parts[0::2]).strip():     # nothing but chords
            toks = [c for p in parts[1::2] for c in self.chords(p, where)]
            reps = [t for t in toks if re.fullmatch(r"\(?x\d+\)?", t)]
            toks = [t for t in toks if t not in reps]
            tail = "".join(" " + r.strip("()") for r in reps)
            return ("| " + "  ".join(toks) + " |" + tail) if toks else (tail.strip() or None)
        text, marks = parts[0], []               # marks: (index into text, chord)
        for chord, after in zip(parts[1::2], parts[2::2]):
            for c in self.chords(chord, where):
                marks.append([len(text), c])
            text += after
        for mark in marks:
            new = snap(text, mark[0])
            if new != mark[0]:
                before = text[:mark[0]] + f"[{mark[1]}]" + text[mark[0]:]
                after = text[:new] + f"[{mark[1]}]" + text[new:]
                self.notes.append(f"{where}: {before.strip()}  ->  {after.strip()}")
                mark[0] = new
        out, last = "", 0
        for i, c in marks:
            out += text[last:i] + f"[{c}]"
            last = i
        out += text[last:]
        out = re.sub(r" {2,}", " ", out).strip()
        return re.sub(r"(\S)(\[[^\]]+\])$", r"\1 \2", out)   # 'name[Bb]' at line end -> 'name [Bb]'


def snap(text, i):
    """Where a chord drawn at text[i] belongs: a syllable start, never inside one."""
    letter = lambda ch: ch.isalpha() or ch == "'"
    if i >= len(text):
        return i
    if not letter(text[i]):                       # 'my[X] heart' -> 'my [X]heart'
        j = i
        while j < len(text) and text[j] == " ":
            j += 1
        return j if j < len(text) else i
    if i == 0 or not letter(text[i - 1]):
        return i                                  # already at a word start
    a = i
    while a > 0 and letter(text[a - 1]):
        a -= 1
    b = i
    while b < len(text) and letter(text[b]):
        b += 1
    word, k = text[a:b], i - a
    if k in syllable_starts(word, loose=True):
        return i
    earlier = [s for s in syllable_starts(word) if s < k]
    return a + (earlier[-1] if earlier else 0)


def syllable_starts(word, loose=False):
    """Rough vowel-group syllable breaks, like tab2html.py; not real hyphenation.
    loose: any split that leaves a sounded vowel on both sides and cuts no vowel group
    (iSing's own 'For|ever' is kept even though strict syllables say 'for|ev|er')."""
    groups = [m.span() for m in re.finditer(r"[aeiouyAEIOUY]+", word)]
    if len(groups) > 1 and re.search(r"[^aeiouy](e|es|ed)$", word.lower()) and groups[-1][1] - groups[-1][0] == 1:
        groups = groups[:-1]                      # silent final e: na|me is one syllable
    if loose:
        return {k for k in range(1, len(word))
                if any(e <= k for _, e in groups) and any(s >= k for s, _ in groups)}
    return [s - 1 if word[s - 1] not in VOWELS else s for s, _ in groups[1:] if s > 0]


def strip_chords(line):
    return re.sub(r" {2,}", " ", re.sub(r"\[[^\]]*\]", "", line)).strip()


def tidy(page):
    """'[%8m7     ]' -> '[%8m7]', '[%7sus4   %7]' -> '[%7sus4][%7]'."""
    def one(m):
        toks = m.group(1).split()
        if all("%" in t or re.fullmatch(r"\(?x\d+\)?", t) for t in toks):
            return "".join(f"[{t}]" for t in toks)
        return "[" + "".join(toks) + "]"          # '[%5(no 3rd)]' is one chord
    return re.sub(r"\[([^\]]*)\]", one, page)


def words_of(pages):
    """Stock slides -> (words, chord rows). A word is [text with its inline chords,
    chords before it, chords trailing it at a line end]; a chord row is
    (number of the word it sits above, the row)."""
    words, rows = [], []
    for page in pages:
        for line in page.split("\n"):
            if not strip_chords(line):
                if line.strip():
                    rows.append((len(words), line.strip()))
                continue
            pending = []
            for tok in re.findall(r"(?:\[[^\]]*\]|[^\s\[])+", line):
                if not re.sub(r"\[[^\]]*\]", "", tok):
                    pending.append(tok)
                    continue
                lead = re.match(r"(?:\[[^\]]*\])*", tok).group(0)
                words.append([tok[len(lead):], "".join(pending) + lead, ""])
                pending = []
            words[-1][2] += "".join(pending)
    return words, rows


def reflow(default, edited):
    """The owner's edited slides with the stock chords put back on the same words.
    iSing keeps edited lyrics as plain text beside the stock slides. -> (slides, exact)"""
    words, rows = words_of(default)
    norm = lambda w: re.sub(r"[^a-z0-9]", "", strip_chords(w).lower())
    new = [[line.split() for line in page.split("\n") if line.strip()] for page in edited]
    flat = [w for page in new for line in page for w in line]
    if not flat:
        return default, True
    old_n, new_n = [norm(w[0]) for w in words], [norm(w) for w in flat]
    pre, post, text = [""] * len(flat), [""] * len(flat), list(flat)
    target = [None] * len(words)              # stock word -> edited word
    left = ""
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old_n, new_n, autojunk=False).get_opcodes():
        for k in range(i1, i2):
            if tag in ("equal", "replace") and j1 + (k - i1) < j2:
                target[k] = j1 + (k - i1)
    for k, (word, before, after) in enumerate(words):
        j = target[k]
        if j is not None:
            plain = strip_chords(word)
            if plain == flat[j] or len(plain) == len(flat[j]):
                text[j] = relay(word, flat[j])
            else:
                text[j] = "".join(re.findall(r"\[[^\]]*\]", word)) + flat[j]
            pre[j] += before
            post[j] += after
            continue
        chords = before + "".join(re.findall(r"\[[^\]]*\]", word)) + after
        later = [t for t in target[k:] if t is not None]
        if later:
            pre[later[0]] = chords + pre[later[0]]
        else:
            left += chords                    # words cut from the end: the band still plays them
    row_at = {len(flat): [left]} if left else {}
    for at, row in rows:
        later = [t for t in target[at:] if t is not None]
        row_at.setdefault(later[0] if later else len(flat), []).append(row)
    out, n = [], 0
    for page in new:
        lines = []
        for line in page:
            lines += row_at.pop(n, [])
            made = []
            for i, _ in enumerate(line):
                tail = post[n + i]
                made.append(pre[n + i] + text[n + i] + (" " + tail if tail and i < len(line) - 1 else tail))
            lines.append(" ".join(made))
            n += len(line)
        if lines:
            out.append("\n".join(lines))
    for extra in row_at.values():
        out.append("\n".join(extra))
    return out, old_n == new_n


def relay(word, plain):
    """Put the inline chords of `word` at the same offsets in `plain` (same length)."""
    out, i = "", 0
    for piece in re.split(r"(\[[^\]]*\])", word):
        if piece.startswith("["):
            out += piece
        else:
            out += plain[i:i + len(piece)]
            i += len(piece)
    return out


class Db:
    def __init__(self, path):
        self.c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)

    def q(self, sql, *args):
        return self.c.execute(sql, args).fetchall()

    def arrangements(self, everything):
        """One dict per arrangement worth exporting, with its target file name."""
        rows = self.q(
            "select a.id, a.idUser, a.name, a.pitchChange, a.capoPosition, s.id, s.title, s.key, s.composer"
            " from Arrangements a join Songs s on s.id = a.idSong where s.downloaded = 1"
            " order by s.title, (a.idUser is null), (trim(a.name) <> 'KS'), a.id")
        mine = {r[5] for r in rows if r[1] is not None}
        out, taken = [], set()
        for aid, user, name, pitch, capo, sid, title, key, composer in rows:
            if user is None and (sid in mine or not everything):
                continue
            base = file_name(title)
            label = name.strip()
            fname = base
            if fname in taken:                    # a second arrangement of the same song
                fname = base + "-" + (pascal(re.sub(r"^KS\b", "", label)) or pascal(label) or "2")
            n = 3
            while fname in taken:
                fname, n = re.sub(r"-?\d*$", "", fname) + f"-{n}", n + 1
            taken.add(fname)
            facts = {}
            for k, v in self.q("select name, value from SongFacts where idSong = ? order by sequence", sid):
                facts.setdefault(k, v.strip())
            out.append(dict(id=aid, name=label, pitch=pitch, capo=capo, song=sid, title=title, key=key,
                            composer=composer, file=fname, primary=fname == base, facts=facts))
        return out

    def sections(self, arr):
        """[(section name, [slide text, ...])] in play order."""
        start = self.q("select id from States where idSong = ? and name = 'Start'", arr["song"])
        cur = start[0][0] if start else None
        out, problems = [], []
        for asid, sec, name, custom in self.q(
                "select a.id, a.idSection, s.name, a.name from ArrangementSections a"
                " join Sections s on s.id = a.idSection where a.idArrangement = ? order by a.sequence", arr["id"]):
            states = [r[0] for r in self.q(
                "select state from Transitions where fromState = ? and toSection = ? order by sequence", cur, sec)]
            if not states:
                problems.append(f"no recorded way into '{name}' from the section before it")
                states = [r[0] for r in self.q(
                    "select state from Transitions where toSection = ? group by state order by count(*) desc limit 1", sec)]
            slides = []
            for st in states:
                default = [r[0] for r in self.q(
                    "select lyrics from Pages where idState = ? and idArrangementSection is null order by offset, id", st)]
                edited = [r[0] for r in self.q(
                    "select lyrics from Pages where idState = ? and idArrangementSection = ? order by offset, id", st, asid)]
                slides += self.merge(default, edited, name, problems)
                cur = st
            out.append(((custom or name).strip(), slides))
        return out, problems

    @staticmethod
    def merge(default, edited, name, problems):
        """Slides for one State: the stock ones, or the owner's edit with the chords put back."""
        default = [tidy(p) for p in default]
        if not any(p.strip() for p in edited):
            return default
        slides, exact = reflow(default, edited)
        if not exact:
            problems.append(f"'{name}': words were changed in iSing; chords put back by matching words, check: "
                            + " / ".join(l for p in slides for l in p.split("\n")))
        return slides


def build(db, arr):
    """-> (chart text, notes for the human)."""
    steps = arr["pitch"] - arr["capo"]
    key = key_name(arr["key"], steps)
    chart = Chart(steps, key in FLAT_KEYS if key else False)
    sections, problems = db.sections(arr)
    chart.notes += problems
    f = arr["facts"]
    writer = f.get("Writer(s)") or f.get("Writers") or arr["composer"]
    publisher = f.get("Publishing") or f.get("Publisher") or f.get("PublishingX")
    ccli = f.get("CCLI")
    credits = " · ".join(x for x in (writer, publisher, f"CCLI #{ccli}" if ccli else None) if x)
    head = [f"{{title: {arr['title']}}}"]
    if key:
        head.append(f"{{key: {key}}}")
    else:
        chart.notes.append(f"iSing key '{arr['key']}' not understood; no key picker")
    if credits:
        head.append(f"{{credits: {credits}}}")
    if arr["capo"]:
        head.append(f"# iSing arrangement has capo {arr['capo']}: chords are written as fingered")
        chart.notes.append(f"capo {arr['capo']} in iSing: check the key and chords are what you play")

    body, seen, names = [], {}, {}
    for name, slides in sections:
        blocks = []
        for slide in slides:
            lines = []
            for raw in slide.split("\n"):
                line = chart.line(raw, name)
                if line is None:
                    continue
                if re.fullmatch(r"x\d+", line) and lines and lines[-1].startswith("|"):
                    lines[-1] += " " + line       # '(x4)' under a chord row
                else:
                    lines.append(line)
            if lines:
                blocks.append("\n".join(lines))
        text = "\n\n".join(blocks)
        if not text:
            continue                              # a crash or fade with nothing on screen
        names[name] = names.get(name, 0) + 1
        if text in seen:
            first = seen[text]
            body.append(f"> {name}" if first == name else f"> {name} = {first}")
        else:
            seen[text] = name
            if names[name] > 1:
                chart.notes.append(f"'{name}' comes round again with different slides; written out in full")
            body.append(f"[{name}]\n{text}")
    text = "\n".join(head) + "\n\n" + "\n\n".join(body) + "\n"
    text = re.sub(r"(> [^\n]+)\n\n(?=> )", r"\1\n", text)   # consecutive repeats sit together

    # Self-check: every chord on the slides is in the chart, in order. Repeats were
    # collapsed, so replay them the way song.js does before comparing.
    by_name, played, cur = {}, [], None
    for line in text.split("\n"):
        m = re.fullmatch(r"\[([^\]]+)\]", line)
        r = re.fullmatch(r"> (?:.* = )?(.+)", line)
        if m and not CHORD.match(m.group(1)):
            cur = m.group(1)
            by_name.setdefault(cur, [])
            played.append(by_name[cur])
        elif r:
            played.append(by_name[r.group(1)])
        elif cur and not line.startswith(("{", "#")):
            found = re.findall(r"\[([^\]]+)\]", line) if not line.startswith("|") else \
                [t for t in line.split() if t != "|" and not re.fullmatch(r"x\d+", t)]
            by_name[cur] += found
    got = [c for sec in played for c in sec]
    if got != chart.source:
        sys.exit(f"SELF-CHECK FAILED for {arr['file']}: slides have {len(chart.source)} chords, chart has {len(got)}")
    return text, chart.notes


def published(tabs):
    """CCLI numbers and file names of the charts already in tabs/."""
    ccli, names = {}, set()
    for path in glob.glob(os.path.join(tabs, "*.cho")):
        name = os.path.basename(path)[:-4]
        names.add(name)
        m = re.search(r"CCLI #(\d+)", open(path, encoding="utf-8").read())
        if m:
            ccli[m.group(1)] = name
    return ccli, names


def status(arr, ccli, names):
    flat = {n.replace("-", "").lower(): n for n in names}
    if arr["file"].replace("-", "").lower() in flat:
        return f"published as {flat[arr['file'].replace('-', '').lower()]}"
    if arr["primary"] and arr["facts"].get("CCLI") in ccli:
        return f"published as {ccli[arr['facts']['CCLI']]}"
    return None


def index_row(arr):
    """-> (title, the <tr> for it)."""
    themes = {THEMES[t.strip()] for t in arr["facts"].get("Theme", "").split(",") if t.strip() in THEMES}
    attr = f' data-themes="{",".join(t for t in THEME_ORDER if t in themes)}"' if themes else ""
    label = arr["name"] or "Key of " + str(key_name(arr["key"], arr["pitch"] - arr["capo"]))
    title = arr["title"] if arr["primary"] else f"{arr['title']} ({label})"
    pad = " " * 20
    return title, (f"\n{pad}<tr{attr}>\n{pad}    <td>{html.escape(title, quote=False)}</td>\n"
                   f"{pad}    <td>{html.escape(arr['composer'], quote=False)}</td>\n{pad}    <td>&mdash;</td>\n"
                   f"{pad}    <td><a href=\"./tabs/song.html?s={arr['file']}\">Local</a>\n{pad}    </td>\n{pad}</tr>")


def add_rows(new):
    """Put the new rows into <tbody id="worship">, which is kept in alphabetical order."""
    path = os.path.join(ROOT, "index.html")
    page = open(path, encoding="utf-8").read()
    a = page.index('<tbody id="worship">') + len('<tbody id="worship">')
    b = page.index("</tbody>", a)
    row = re.compile(r"\n[ \t]*<tr[^>]*>.*?</tr>", re.S)
    rows = row.findall(page[a:b])
    rest = row.sub("", page[a:b])
    order = lambda r: re.sub(r"[^a-z0-9 ]", "", html.unescape(re.search(r"<td>(.*?)</td>", r, re.S).group(1)).lower()).strip()
    rows = sorted(rows + [r for _, r in new], key=order)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(page[:a] + "".join(rows) + rest + page[b:])


def main(argv):
    if not argv or argv[0] not in ("list", "export"):
        sys.exit(__doc__)
    cmd, args = argv[0], argv[1:]
    opt = {"--db": None, "--out": os.path.join(ROOT, "tabs")}
    flags, only = set(), []
    while args:
        a = args.pop(0)
        if a in opt:
            opt[a] = args.pop(0)
        elif a.startswith("--"):
            flags.add(a)
        else:
            only.append(a)
    db = Db(opt["--db"] or find_db())
    arrs = db.arrangements("--all" in flags)
    ccli, names = published(os.path.join(ROOT, "tabs"))

    if cmd == "list":
        todo = 0
        for a in arrs:
            st = status(a, ccli, names)
            todo += st is None
            print(f"{a['file']:<45} {key_name(a['key'], a['pitch'] - a['capo']) or '?':<4} "
                  f"{a['name'] or '-':<22} {st or 'TO DO'}")
        print(f"\n{len(arrs)} arrangements, {todo} to do")
        return

    unknown = set(only) - {a["file"] for a in arrs}
    if unknown:
        sys.exit(f"no such arrangement: {', '.join(sorted(unknown))} (see `list`)")
    os.makedirs(opt["--out"], exist_ok=True)
    rows, wrote = [], 0
    for a in arrs:
        if only and a["file"] not in only:
            continue
        st = status(a, ccli, names)
        if st and not only and "--force" not in flags:
            continue
        text, notes = build(db, a)
        with open(os.path.join(opt["--out"], a["file"] + ".cho"), "w", encoding="utf-8") as fh:
            fh.write(text)
        wrote += 1
        print(f"{a['file']}.cho" + (f"  (overwrote: was {st})" if st else ""))
        for n in notes:
            print("    " + n)
        if not st:
            rows.append(index_row(a))
    print(f"\nwrote {wrote} charts to {opt['--out']}; every slide chord accounted for")
    if "--index" in flags and rows:
        add_rows(rows)
        print(f"added {len(rows)} rows to index.html (YouTube cells are &mdash; for the owner to fill)")

if __name__ == "__main__":
    main(sys.argv[1:])
