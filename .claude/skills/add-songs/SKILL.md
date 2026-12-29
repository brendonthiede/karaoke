---
name: add-songs
description: Turn each tmp/<Name>/ folder of iSing Worship frames into tabs/<Name>.cho, add its row to index.html, then commit and push.
disable-model-invocation: true
---

Each `tmp/<Name>/` holds the **frames** (`chord_*.png`) that `screen-grabber.sh` cut from one iSing Worship recording, in play order. `<Name>` is the chart's filename. The frames are the supplied source that AGENTS.md asks for: every lyric and chord in the chart is transcribed from one.

## 1. Queue the folders

Queue every `tmp/<Name>/` that has no `tabs/<Name>.cho`. A folder whose chart exists is already published and may have been hand-edited since, so it is **skipped**.

Done when every sub folder of `tmp/` is queued or skipped.

## 2. Sort every frame

For each queued song, Read every frame in order and give it one kind:

- **Slide**: lyric lines with chord **labels** above them, or rows of labels alone (intro, interlude, outro).
- **Credits**: four lines at the bottom left of the opening slides: title, author, publisher, CCLI number.
- **Sidebar**: the iSing section list at the left edge of a frame taken while the recording starts or stops. It names the sections in play order.
- **Noise**: OBS, the window switcher, a blank screen, or a slide identical to the one before it.

Done when every frame of every queued song has a kind.

## 3. Write `tabs/<Name>.cho`

Header, in the shape of `tabs/_template.cho` (three directives, no `{artist}`):

- `{title: …}` as the credits slide spells it.
- `{key: …}` is never shown in a frame: use the chord the song resolves to, `Em` for a minor song.
- `{credits: <author> · <year> <publisher> · CCLI #<number>}`. A public domain song is `{credits: Traditional · CCLI #<number>}`.

Body:

- One `[Section]` per sidebar entry. Where the sidebar is unreadable, name by structure: `Intro`, `Verse 1`, `Chorus`, `Interlude`, `Bridge`, `Outro`.
- A slide's line breaks are the chart's line breaks. Two slides of one section are separated by a blank line.
- A row of labels with no lyric is a chord line: `| F  Dm  Bb |`.
- A section played again with the same lyrics and labels is `> Chorus`. One played again with different labels is written out under its own name.
- Each label goes inline before its syllable, placed by the rules below.

Done when every label on every slide is in the chart, in frame order, and every **guess** is written down for the report.

### Placing a label

A label is drawn **centered** on the x where its syllable starts, so a wide `Csus4/G` begins far left of its syllable and a narrow `F` barely left of it. Compare the label's center, never its left edge, with the syllable starts on the lyric line.

Measure the x-ranges; reading them by eye lands a syllable early. `/usr/bin/python3` has PIL (the linuxbrew `python3` does not): the bright-pixel column gaps on a label row and on its lyric row give the range of each label and each word.

Three cases move a label off its syllable start:

- **Flush left.** A first label too wide to center inside the line's left edge is drawn at the edge, and every later label on that line sits right of its syllable by half the first label's width. Subtract that before comparing.
- **Trailing.** A label centered past the end of the lyric follows the last word: `cross [Dsus]`.
- **Pushed.** Labels that would collide, and the last label on some lines, sit right of their syllable by an amount with no rule, so they land mid-word. Take the syllable *number* the other verses use at that point in the melody. Where the verses disagree or there is only one, take the later syllable. Either way it is a **guess**.

## 4. Add the rows

Add one row per song to `<tbody id="worship">` in `index.html`, at its alphabetical place by title, as AGENTS.md "Adding a song" describes: the author from the credits in the second column, `&mdash;` for YouTube, `data-themes` read from the lyrics just transcribed.

Done when every chart written in step 3 has exactly one row linking `song.html?s=<Name>`.

## 5. Commit and push

Stage only the new charts and `index.html`. Commit as `feat: add <Title>, <Title>` and `git push origin master`.

Done when `git status -sb` shows `master` level with `origin/master`.

## 6. Report

List the songs added, the folders skipped, every guess as `line → the alternative placement`, and that each YouTube cell is empty for the owner to fill.
