# AGENTS.md

Static karaoke/chord-chart site. No build step, no dependencies — plain HTML/CSS
served straight from disk (`python3 -m http.server`, see README).

## Layout

| Path | What's in it |
|---|---|
| `index.html` | Main song table. One `<tr>` per song. |
| `christmas.html` | Second playlist, same table format. |
| `tabs/` | Chord charts: `.cho` (song format, rendered by `song.html`), `.html` (older hand-written tabs), `.txt`/`.tab` (chord-over-lyric source). |
| `media/` | Local karaoke video files. |
| `audio/` | iSing stems as plain `.ogg`, one folder per song, and `audio/tracks/*.json` (below). 19 GB, git-ignored: licensed recordings, never commit or deploy them. |
| `icons/` | App icons (manifest, iOS home screen), all resized from `source.jpg`; `favicon.ico` is a 32px PNG cropped from it. |
| `relay/` | Cloudflare Worker that syncs autoscroll between devices. The only non-browser runtime code; dev and deploy with `npx wrangler@4`. |
| `tools/` | Python converters (see below). Not served — dev-time only. |
| `scripts/` | Browser JS: `song.js` (`.cho` renderer, repeats, key picker), `timeline.js` + `autoscroll.js` + `sync.js` (stage view and sync, below), `fitscreen.js`, `pages.js` (page-turner view, below), `lyrics.js` + `pptx.js` (lyrics without chords: projector screen and slides, below), `track.js` + `pitch.js` + `audiofolder.js` (backing track, below), `sorttable.js` (clickable column headers on the song tables), `device.js` (screen wake lock + offline registration; every page loads it), `enableToggleChords.js`. |
| `*.css` | Pure.css + Font Awesome, vendored. `style.css` is ours. |

## Adding a song

1. Write `tabs/SongTitle.cho` (format below). Filenames are PascalCase, no spaces.
2. Add a row to the `<tbody>` in `index.html` (`<tbody id="worship">` is kept in alphabetical order by title):

```html
<tr>
    <td>Song Title</td>
    <td>Show or Artist</td>
    <td><a href="https://youtu.be/...">YouTube</a></td>
    <td><a href="./tabs/song.html?s=SongTitle">Local</a>
    </td>
</tr>
```

`index.html` opens on the worship rows only, all of them `.cho` charts; `index.html?all`
("All songs" in the menu) adds the first `<tbody>`, the older karaoke rows. A click on a
column header sorts by it (A-Z, Z-A, then back to page order), on `christmas.html` too.
`sorttable.js` moves the rows of both `<tbody>`s into one list and draws the stripes, so
anything that filters must hide rows, never a `<tbody>`, and call `restripe()` after.

The 4th column links `song.html?s=Name` for a `.cho`, or a `.html`, `.txt`, `.pdf`,
or a file in `media/` — whatever exists. Use `&mdash;` for a cell with nothing
to link rather than inventing a URL.

A worship row also gets `<tr data-themes="Praise,Trust">`, read from its lyrics;
the theme menu on `index.html` is built from these. Reuse the existing theme
names (Praise, Thanksgiving, Majesty, Forgiveness, Faithfulness, Trust,
Surrender, Presence, Love, Hope) before adding a new one.

**Never fabricate a YouTube link.** Leave it as `&mdash;` and say so; the owner
fills it in. Several existing links are unverified.

## Song format (`tabs/*.cho`)

`tabs/song.html?s=Name` fetches `tabs/Name.cho` and `scripts/song.js` renders it
into the same DOM the older hand-written tabs use (`.column` divs, `.section`
spans, inline `.chord` spans, `pre.chord`, `details[data-repeat]`). The seven
newest songs are in this format; `tabs/BetterIsOneDay.cho` shows everything.

```
{title: Better Is One Day}
{artist: Matt Redman}
{key: E}
{credits: Redman · 1995 Thankyou Music · CCLI #1097451}

| E    | E    | A    | B    |

[Verse 1]
How [E]lovely is Your dwelling place
[A]O Lord al[B]mighty

[Chorus]
[E/G#]Better is [A]one day in Your courts
-->  | E    | A    | B    |

> Chorus
> Turnaround = Intro
---
# comment
```

Line rules, checked in this order:

| Line | Meaning |
|---|---|
| `{name: value}` | `title`, `artist` (heading is `Title - Artist`), `key` (enables the key picker), `credits` (small footer line). Timing directives (`tempo`, `time`, `bars`, `hold`, …) are in `docs/autoscroll-plan.md`; `tempo`/`time`/`bars` after the first non-blank line, and every `{hold}`, are kept in place and never rendered |
| `… {1}` at line end | this line lasts that many bars (`{0.5}` allowed); stripped before the rules below |
| `# …` | comment, not rendered |
| `[Name]` alone on a line | section header; starts a column with `id` = slug (`Chorus 3` → `chorus3`) |
| `> Name` / `> Label = Name` | collapsed repeat of section `Name`, labelled `Label`; its own column |
| `---` | column break with no header |
| only chords plus `\|`, `x3`, `...`, `-->` | chord-only line → `pre.chord`; consecutive lines share one `<pre>`, a blank between two splits them |
| a chord-only line with bar lines and a `.` or a `_` | rhythm line → `div.rhythm`: `.` is a one-beat rest, each `_` holds the chord a beat longer, so `\| . . . D \| A_ D G \| D___ \|` is three rests and a quarter, a half and two quarters, a whole. A drawn note sits above each chord, one box per bar, and the line wraps only between bars. Quarter, half, dotted half and whole only |
| blank | an empty line; dropped right after a section header and at the end of a column |
| anything else | lyric line, `[chords]` inline; runs of 2+ spaces are kept with `&nbsp;` |

Chords are `[A-G][#b]?` + any of `m maj min dim aug sus add + digits` + optional
`/bass`, optionally in parens. The grammar is strict so `Amen`, `Be`, `Go` on a
line of their own stay lyrics.

**Key picker.** With `{key: G}` the header gets a `<select>` of the 12 keys in that
mode. Picking one transposes every chord, chord line and repeat; flat keys (F, Bb,
Eb, Ab, Db, Gb and their relative minors) spell flats, others sharps. At the
written key chords render exactly as typed. The choice is remembered per song in
`localStorage` like the full-screen zoom. Write the file in the key you actually
play; the picker is for the day someone else sings it.

Do not pass `?key=` in links; there is no such parameter. Add one to `song.js`
if a pinned-key link is ever needed.

**Playlist mode.** `song.html?s=B&p=A,B,C` adds Prev/Next (header links, arrow
keys, and a pair in the full-screen controls) that step through `A`, `B`, `C` in
place: the next `.cho` is fetched and re-rendered without a page load, so full
screen survives. The URL is the whole state. `index.html` builds it: a search box above the table fuzzy-matches `.cho` songs
by title and show/artist (click or Enter adds one) and, as you type, narrows the table to the rows
containing the text, the picked list reorders by
dragging ☰ and drops a song with ✕ (or all of them with "Clear playlist"), it is
kept in `localStorage.playlist` across reloads, and a "Play (n)" menu link opens them in list order.
Only `.cho` songs can be in a playlist; convert a static tab first.

## Full screen mode

`scripts/fitscreen.js` adds a "Full screen" link to a tab's header. It hides the
page chrome and searches font size against one, two and three columns for the
largest readable size where the whole song fits with no overflow, then remembers
your `+`/`-` nudges per song as a step offset from that fit (never an absolute
px size, so the same offset holds in portrait, landscape and on a laptop).

`tabs/song.html` and the newest static tabs have it. Any other tab gets it with one line:

```html
<script src="../scripts/fitscreen.js"></script>
```

It needs `<div id="song">` and finds the header menu itself. The `<meta
name="apple-mobile-web-app-capable">` tags exist so Add to Home Screen on iOS
launches chrome-free — iPadOS Safari won't fullscreen a non-video element, so
that's the only way to actually lose the address bar there.

## Pages (page turner)

`scripts/pages.js` adds a "Pages" link to every `song.html` chart, tempo or not: one
column, sized so the longest line fills the width, with collapsed repeats opened and
the song title in a slim bar across the top. A
pedal (JSP-01 or similar) centers the next block per press: Page Down, ↓, → or
space forward; Page Up, ↑, ← back. A block is the lines a blank line separates in the
`.cho` (found from layout, so a section name joins the block under it); one taller
than the screen starts at the top. Past either end of a song it steps to the
next/previous song in the playlist (`?p=`). `+`/`-`
size, remembered per song as steps; Esc exits.

**iOS pedals.** Since iOS 18.4, Safari sends no key events from a pedal that pairs as
keyboard + pointer (the JSP-01; WebKit bug 290779) unless a text field has focus, so
Pages and Autoscroll keep a hidden `#pedal` input (`inputmode="none"`) focused. iOS
only focuses on a tap: entering the view counts, and a follower that the leader
switched into a view needs one tap on the screen. Key guards that skip `INPUT`
targets must exempt `#pedal`. A focused field also bounces iPad Safari out of full
screen, so neither view requests it on iPad, and leaving full screen never closes
them (only ✕ or Esc does).

With a room set, "Lead (n)" on `index.html` opens a song with `{tempo}` in autoscroll
and any other in Pages, and a leader already paging stays in Pages. Each turn
publishes `{view: "pages", song, line}` through `sync.js`, where `line` is the index
of the block's first text node, the same on any screen size, so followers center the
same block. A follower's pedal turns its own screen until the leader's next turn; its "Lead"
button takes over. The role (`?role=`) lives in `sync.js`, shared by both views.

## Lyrics (projector screen and slides)

`scripts/lyrics.js` turns a parsed chart into lyrics with no chords, a block at a time:
the lines a blank line separates in the `.cho`, repeats written out. A whole-line
`(We do)` is a sung echo and stays; one that reads like a note to the band (`(repeat)`,
`(slow down)`, `(x3)`: the `BAND` pattern) is dropped. Two things use it, both linked
under the picked list on `index.html`:

- **Lyric slides (.pptx)** downloads the playlist as PowerPoint slides for Proclaim
  (Add Item → Import PowerPoint), and **One .pptx per song** the same slides as a file
  named after each song, since Proclaim makes one service item of a file. The browser
  asks once to allow several downloads. The slides: white Arial on black, 16:9, one block per slide (over
  six lines: two even slides, `x2`: the slide twice), one type size per song, a title
  slide carrying `{credits}` before each song and a blank one after. `scripts/pptx.js`
  writes the file with no library (an uncompressed zip of XML parts); a change there
  needs opening the result in PowerPoint, which refuses a part it does not like.
- **Lyrics screen** (`tabs/lyrics.html`, shown once a room is set) is for the projector:
  it shows the block the room's leader is on, sized to fill the screen, the song title
  until the first words and `{credits}` through the first block. It never publishes and
  has no role. Click it, or press `f`, for full screen.

Following a Pages leader depends on a count: the leader publishes the text node its
block starts at, and `groups()` in `lyrics.js` counts the text nodes `render()` in
`song.js` makes for each block, without rendering. Change which text nodes a chart gets
and both must change. `song_check.js` pins the count on a sample; to check every chart,
open each in a browser and compare `Lyrics.groups(model).at(-1).last + 1` with the number
of non-blank text nodes in `#song` (all `<details>` open). A leader on autoscroll
publishes its clock instead, and the screen takes the block from the timeline, two beats
early so the words are up before they are sung.

## Autoscroll (stage view)

A chart with `{tempo}` gets an "Autoscroll" menu link: one column, repeats and
`x3` written out, scrolled by a beat clock so the current line sits on the now
line a third of the way down. Play counts in one bar (big 1, 2, 3, 4) unless the
chart says `{count: 0}` or another number. Design, directives and controls are in
`docs/autoscroll-plan.md`. Keys: space play/pause, →/Page Down play, ←/Page Up
pause, ↑/↓ nudge a line, Home restart, `t` ×4 tap tempo, `[`/`]` ∓2%, `+`/`-`
size, Esc exit. Tap a line to sync there, tap a section name to jump there
paused, drag to peek (the clock takes the view back 3 s later). While it is on,
the arrows drive the clock, not Prev/Next song.

**Sync across devices.** Each device types the band's room word into the field on
`index.html`. "Lead (n)" opens the picked songs with `&role=lead` and publishes
the clock; "Follow" opens `song.html?role=stage`, which waits for the leader and
opens whatever it is on. Any follower can press "Lead" to take over. "Play (n)"
never publishes. `scripts/sync.js` carries the state: a WebSocket to the relay
(`relay/`, a Cloudflare Worker) plus a `BroadcastChannel` between tabs on one
machine. `RELAY` in `sync.js` is the deployed address; set
`localStorage.relay = "ws://…"` to point one browser elsewhere.

To try it locally: `cd relay && npx wrangler@4 dev` (port 8787; pages served
from `localhost` use it automatically), serve the site, and open a leader and a
follower in two browser profiles, or a normal and a private window, so they don't
share storage. Two tabs in one profile sync over `BroadcastChannel` even with no
relay.

## Backing track

`scripts/track.js` adds a "Backing track" link to a `song.html` chart when it finds
`tracks/<Name>.json` for it (where it looks is under "Where the audio is"). It opens a
bar along the bottom: play/pause, position, a jump-to-section menu, and a level each for
band, guitar and vocals (remembered). Nothing is fetched until the bar is opened; then
every file of the song is decoded (a few hundred MB of memory for a long song) and
started on the Web Audio clock, so joins are sample-exact. Next/Prev in a playlist keeps
the bar and loads the next song's track.

**Key.** The track plays in the key showing in the chart's key picker, and follows it
live. The shift is `pitch` (the arrangement's own) plus the distance from the track's
`chartKey` to the picked key, taken the shorter way round (−6 to +5). At zero the audio
is untouched; otherwise it goes through `scripts/pitch.js`, an AudioWorklet (so key
change needs localhost or HTTPS) that stretches the sound in overlapped ~80 ms pieces
and resamples it. Fine for a few semitones, rougher past that. The arrangement's
`tempoChange` (read as a percentage) is applied by playing the files faster or slower
and letting the shifter take the pitch back.

**Where the audio is.** Never on the public site or in the repo. Two places, tried in
this order:

1. *The folder picked on this computer.* "Audio folder…" under the playlist on
   `index.html` opens a folder picker; pick the copy of `audio/` (the folder holding
   `tracks/` and a folder per song, on the disk or a USB drive). `scripts/audiofolder.js`
   keeps the folder's handle in IndexedDB and `track.js` reads files through it, so the
   hosted site plays local audio with no server and nothing uploaded. Chrome and Edge on
   a computer only (File System Access API). In a new browser session the handle may
   need permission again: the "Backing track" link still shows, and the click on it is
   what lets the browser ask. A chart the folder has no track for falls through to 2.
2. *`audio/` beside the site,* over HTTP: a local server run from a clone that has the
   folder.

Only the computer feeding the speakers needs the audio. The folder picker can't be
driven from a test: stand in for it with `navigator.storage.getDirectory()` and a
replaced `showDirectoryPicker` (the re-ask path has only been read, not run).

**Tracks.** `python3 tools/ising2audio.py write` regenerates every `audio/tracks/*.json`
from `client.db` in a couple of seconds: run it after adding or renaming an iSing chart,
and copy `audio/tracks/` to any other copy of the folder.
A track is named after the chart it plays under (the arrangement's own chart, else the
one with the same CCLI number) and lists each file with the second it starts at, its
stem, and the section start times. How the timing was worked out is in
`docs/ising-format.md` under "Audio".

Not checked by ear against the app: whether it fades anything at a join (we sum), and
`States.levelAcoustic`, which we apply as the guitar's level for that State.

## Offline

`sw.js` is a network-first service worker, registered from `scripts/device.js`
(every page loads it, so a new tab must too). On install, and again whenever the index opens online, it
crawls the `./tabs/…` links in `index.html` and `christmas.html` and caches each
one (`song.html?s=Name` → `Name.cho`). A new song only needs its row; nothing in
`sw.js` changes. Shared CSS/JS live in its `SHELL` list. Add a new one there.
`media/` and `audio/` are never cached. Service workers need HTTPS or localhost, so offline
does not work over `http://<lan-ip>`.

## tools/

All five converters print usage when run with no args and self-check: they assert every
chord in the source survives into the output in the same order, and fail the run
if one goes missing.

```
python3 tools/ising2cho.py list | export [--index] [Name ...]
python3 tools/ising2audio.py list | write [Name ...]
python3 tools/html2cho.py  <in.html> <out.cho>
python3 tools/tab2html.py  <in.txt> <out.html> <title> <heading>
python3 tools/transpose.py <in.txt> <out.txt> <semitones>
node    tools/song_check.js
```

`song_check.js` also covers `scripts/timeline.js` (beats, tempo map, holds for
autoscroll), `scripts/lyrics.js`, `scripts/pptx.js` and `scripts/pitch.js`. For a chart with `{tempo}`, `timeline(parse(text)).warnings` lists every
chord line whose length can't be inferred and needs a `{n}`.

`ising2cho.py` writes charts straight from the iSing Worship database, a plain
SQLite file (`%APPDATA%/iSingWorship/client.db`; a copy is kept git-ignored at
`tmp/ising/client.db`, and holds account data: never commit it). It is a supplied
source in the sense of "Lyrics" below, and replaces recording and reading frames.
`list` shows every arrangement and whether a chart with the same file name or CCLI
number exists; `export` writes the missing ones to `tabs/` in the arrangement's key
(`--index` also adds their rows in alphabetical place, YouTube as `&mdash;`, themes mapped from iSing's
own Theme fact). It never overwrites a chart unless named or `--force`d. Three
things it prints need a human look: chords iSing stores mid-syllable, moved to the
syllable start; sections whose lyrics the owner edited in iSing, where chords are
put back by matching words; and anything not in the chord grammar.

`html2cho.py` converts a hand-written tab to the `.cho` format: a `.column` with
no header becomes `---`, an HTML comment becomes `#` lines, `&nbsp;` becomes a
space. It does not know the key — add `{key: …}` by hand. For a chord-over-lyric
`.txt` source, run `tab2html.py` then `html2cho.py` on its output.

`song_check.js` is the self-check for `scripts/song.js` (parsing and transposing);
run it after touching that file.

`transpose.py` rewrites chord names in a `.txt` in place, keeping each at its
original column. It **always spells with sharps** — fine for A/D/E, wrong for flat
keys (you'll get `A#` where you want `Bb`). The in-browser picker in `song.js`
gets this right; prefer it.

`tab2html.py` inlines chords into the lyrics. What it handles, all learned from
real source files:
- **Column drift.** Charts hand-align their chord columns one to three
  characters right of where the word starts, so a literal column mapping lands
  mid-syllable (`me[D]rcy`). Each chord snaps to the nearest word start.
- **Two chords on one word.** The second goes mid-word at a syllable break
  (`[A]a[E/G#]ble`), via a rough vowel-group heuristic — not real hyphenation.
  This is the piece most likely to need a hand-fix.
- **Chords past the end of a lyric line** (pickups into the next line) are
  appended after `&nbsp;`.
- **`(A)`** — parenthesized optional chords; parens preserved in the output.
- **`Page 1/3`** PDF-export artifacts are stripped. They matter: one can land
  between a chord line and its lyric and break the pairing.
- **Wide gaps** separating two phrases on one line become `&nbsp;&nbsp;`, since
  HTML collapses runs of spaces.

It prints every chord it adjusted so a human can spot-check a handful of lines
instead of proofreading the whole song.

## Generated tabs get hand-edited — check before regenerating

This applies to the 20 older static `.html` tabs (everything not yet a `.cho`).
`tabs/GoodnessOfGod.cho` was generated, then edited by hand: different chord
voicings (`D/A`, `Esus`), a changed word, and repeated sections collapsed to
`(repeat)`. None of that is in `tabs/GoodnessOfGod.txt`.

Re-running `tab2html.py` on that song would silently wipe all of it. Before
regenerating any tab, diff the existing `.html` against a fresh conversion into
a scratch path and look at what differs. If the `.html` has diverged, it is the
source of truth — leave it alone, or fold the edits back into the `.txt` first.

## Lyrics: work only from supplied files

Do not write out lyrics from memory, and do not invent chord placements by ear —
that produced a chart that was wrong on both chord order and syllable
placement, and had to be redone by hand.

Ask for a chord-over-lyric source file. The whole pipeline depends on it: the
chord's column above the lyric is what determines placement. Without that, there
is nothing to convert.

A license (CCLI, iSing Worship, Proclaim) can't be shared with an agent, but its
*exports* can — drop the file in the repo and work from it. Note that Proclaim's
"export chord chart" can produce a lyrics-only sheet with no chords in it;
verify before building on it.

## Environment notes

`poppler-utils` is not installed (no `pdftotext`/`pdftoppm`). Extract PDF text
with Python instead:

```python
import fitz  # pymupdf, installed
print(''.join(p.get_text() for p in fitz.open('file.pdf')))
```
