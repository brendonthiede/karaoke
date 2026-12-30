// node tools/song_check.js — the smallest checks that fail if scripts/song.js parsing or
// transposing, or scripts/timeline.js timing, breaks. No DOM needed: both export their
// pure functions under node.
const assert = require("assert");
const { parse, transposeChord, isChordLine, playlist, rhythm } = require("../scripts/song.js");
const { timeline, beatAt, secondsAt, cellBars } = require("../scripts/timeline.js");

// chord-line detection
assert.ok(isChordLine("| E    | E    | A    | B    |"));
assert.ok(isChordLine("-->  | E    | A    | B    |"));
assert.ok(isChordLine("| G ...   |"));
assert.ok(isChordLine("Bm  A/C# D  D/F# A  G"));
assert.ok(!isChordLine("Amen"), "Amen is a lyric");
assert.ok(!isChordLine("Be still"), "Be is a lyric");
assert.ok(!isChordLine("x3"), "x3 alone is a lyric");

// rhythm lines: `.` is a one-beat rest, each `_` holds the chord a beat longer
assert.ok(isChordLine("| . . . D | A_  D  G | D___ |"));
assert.ok(!isChordLine(". . ."), "dots alone are a lyric");
assert.deepStrictEqual(rhythm("--> | . . D | A_ D | D___ || x2"), {
    lead: "-->", tail: "x2",
    bars: [[{ chord: null, beats: 1 }, { chord: null, beats: 1 }, { chord: "D", beats: 1 }],
        [{ chord: "A", beats: 2 }, { chord: "D", beats: 1 }], [{ chord: "D", beats: 4 }]],
});
assert.strictEqual(rhythm("| E | A ... | B |"), null, "no rest or hold: a plain chord line");
assert.strictEqual(rhythm("A_ D"), null, "no bar lines");

// line classification
const { meta, blocks } = parse([
    "{title: Song}", "{key: Bm}", "# comment", "[Bridge]", "", "[C#m7]My heart [B]out", "",
    "Amen", "> Chorus", "> Turnaround = Intro", "---", "| E | A |", "| B |", "", "| E |",
].join("\n"));
assert.deepStrictEqual(meta, { title: "Song", key: "Bm" });
assert.deepStrictEqual(blocks.map((b) => b.type),
    ["section", "blank", "line", "blank", "line", "repeat", "repeat", "break", "pre", "blank", "pre"]);
assert.strictEqual(blocks[0].name, "Bridge");
assert.deepStrictEqual(blocks[2].parts, [{ chord: "C#m7" }, { text: "My heart " }, { chord: "B" }, { text: "out" }]);
assert.deepStrictEqual(blocks[5], { type: "repeat", label: "Chorus", target: "Chorus" });
assert.deepStrictEqual(blocks[6], { type: "repeat", label: "Turnaround", target: "Intro" });
assert.deepStrictEqual(blocks[8].lines, ["| E | A |", "| B |"]);

// transposition
assert.strictEqual(transposeChord("C#m7/E", 3, true), "Em7/G");
assert.strictEqual(transposeChord("Gb", 2, false), "G#");
assert.strictEqual(transposeChord("Gb", 3, false), "A");
assert.strictEqual(transposeChord("A#", -1, true), "A");
assert.strictEqual(transposeChord("(A)", 2, false), "(B)");
assert.strictEqual(transposeChord("Dbsus4", -1, false), "Csus4");
assert.strictEqual(transposeChord("Gbmaj7/Bb", 5, true), "Bmaj7/Eb");
assert.strictEqual(transposeChord("x2", 5, true), "x2");

// playlist URL
assert.deepStrictEqual(playlist("?s=B&p=A,B,C"), { list: ["A", "B", "C"], at: 1 });
assert.deepStrictEqual(playlist("?s=B&p=A,../x,B,B"), { list: ["A", "B"], at: 1 }, "bad and duplicate names dropped");
assert.deepStrictEqual(playlist("?s=A"), { list: [], at: -1 });

// directives: header ones are meta, body ones are positioned; `{n}` suffix is a bar count
{
    const { meta, blocks } = parse([
        "{title: T}", "{tempo: 80}", "", "[V]", "{tempo: 60}", "Hello {1}", "| E | A | {0.5}", "{hold}", "{key: C}",
    ].join("\n"));
    assert.deepStrictEqual(meta, { title: "T", tempo: "80", key: "C" }, "body {tempo} does not overwrite the header");
    assert.deepStrictEqual(blocks.map((b) => b.type), ["blank", "section", "directive", "line", "pre", "directive"]);
    assert.deepStrictEqual(blocks[2], { type: "directive", name: "tempo", value: "60" });
    assert.deepStrictEqual(blocks[3], { type: "line", parts: [{ text: "Hello" }], bars: 1 });
    assert.deepStrictEqual(blocks[4], { type: "pre", lines: ["| E | A |"], bars: [0.5] });
    assert.deepStrictEqual(blocks[5], { type: "directive", name: "hold", value: "" });
    assert.strictEqual(parse("Amen {to}").blocks[0].parts[0].text, "Amen {to}", "only a number is a bar count");
}

// cell rule
assert.strictEqual(cellBars("| E    | E    | A    | B    |"), 4);
assert.strictEqual(cellBars("-->  | C    | F    | G    |"), 3);
assert.strictEqual(cellBars("| G ...   |"), 1);
assert.strictEqual(cellBars("| E | A | x2"), 4);
assert.strictEqual(cellBars("| C#  G#  Eb | x2"), null, "three chords in a cell");
assert.strictEqual(cellBars("Bm  A/C# D"), null, "no bar lines");

// timeline
assert.strictEqual(timeline(parse("{title: T}\nHello")), null, "no {tempo}, no timeline");
assert.strictEqual(timeline(parse("{tempo: 60}\nHello")).events[0].start, 4, "one bar of count-in by default");
assert.strictEqual(timeline(parse("{tempo: 60}\n{count: 0}\nHello")).events[0].start, 0, "{count: 0}: none");
{
    const tl = timeline(parse([
        "{tempo: 60}", "{count: 1}",
        "| E | A |",
        "[Chorus]", "One", "Two {1}", "", "(Acapella)", "Three", "x3",
        "[Bridge]", "{tempo: 120}", "{time: 3/4}", "| C D | G |", "{hold}",
        "> Chorus", "> Gone",
    ].join("\n")));
    const ev = tl.events.map((e) => [e.text, e.section, e.start, e.beats]);
    assert.deepStrictEqual(ev, [
        ["| E | A |", null, 4, 8],          // after a one-bar count-in, cell rule: 2 bars
        ["One", "Chorus", 12, 8],           // default 2 bars
        ["Two", "Chorus", 20, 4],           // `{1}`
        ["(Acapella)", "Chorus", 24, 0],    // a direction takes no time
        ["Three", "Chorus", 24, 8],         // `x3` repeats the group since the blank
        ["Three", "Chorus", 32, 8],
        ["Three", "Chorus", 40, 8],
        ["| C D | G |", "Bridge", 48, 6],   // cell rule fails: lyric default, in 3/4
        ["One", "Chorus", 54, 6],           // repeat replays the section, still 3/4
        ["Two", "Chorus", 60, 3],
        ["(Acapella)", "Chorus", 63, 0],
        ["Three", "Chorus", 63, 6],
        ["Three", "Chorus", 69, 6],
        ["Three", "Chorus", 75, 6],
    ]);
    assert.strictEqual(tl.end, 81);
    assert.deepStrictEqual(tl.events.map((e) => (e.head ? "H" : e.gap ? "g" : ".")).join(""), ".H.g.ggHH.g.gg",
        "a head starts each section pass, a gap follows a blank or starts an x3 pass");
    assert.deepStrictEqual(tl.tempo, [{ beat: 0, bpm: 60 }, { beat: 48, bpm: 120 }]);
    assert.deepStrictEqual(tl.holds, [54]);
    assert.deepStrictEqual(tl.warnings, ['No section "Gone" to repeat', 'Bridge: "| C D | G |" needs a {n} bar count']);

    // beats <-> seconds across a tempo step, freezing at a hold
    assert.strictEqual(secondsAt(tl, 0, 48), 48);
    assert.strictEqual(secondsAt(tl, 40, 52), 8 + 2);
    assert.strictEqual(beatAt(tl, 0, 10), 10);
    assert.strictEqual(beatAt(tl, 40, 10), 52);
    assert.strictEqual(beatAt(tl, 40, 60), 54, "stops at the hold");
    assert.strictEqual(beatAt(tl, 54, 1), 56, "resumes from the hold");
    for (const b of [0, 13.5, 47, 50]) assert.strictEqual(beatAt(tl, 0, secondsAt(tl, 0, b)), b);
}
// lyrics (scripts/lyrics.js): blocks without chords, and the text nodes each takes in the rendered chart
{
    const { groups, clockGroups, slides } = require("../scripts/lyrics.js");
    const chart = parse([
        "| G | C |", "", "[Verse 1]", "A[G]maz[C]ing grace", "(We [G]do)", "(Echo)", "(repeat)", "", "How [G]sweet  the sound [D]", "x2",
        "", "[Chorus]", "| G_ . D |", "My chains are [G]gone", "--> | G | C |", "", "> Chorus", "> Tag = Chorus", "one more [C]line",
    ].join("\n"));
    const g = groups(chart);
    assert.deepStrictEqual(g.map((x) => [x.section, x.first, x.last, x.times, x.lines]), [
[null, 0, 0, 1, []],                                                             // the intro's <pre>
        ["Verse 1", 1, 11, 1, ["Amazing grace", "(We do)", "(Echo)"]],                   // name, then 5 + 3 + 1 + 1 nodes; `(repeat)` is not sung
        ["Verse 1", 12, 16, 2, ["How sweet the sound"]],
        ["Chorus", 17, 23, 1, ["My chains are gone"]],                                   // name, G and D of the rhythm line, 3, <pre>
        ["Chorus", 24, 30, 1, ["My chains are gone"]],
        ["Tag", 31, 40, 1, ["My chains are gone", "one more line"]],
    ]);
    assert.deepStrictEqual(slides(chart).map((x) => x[0]), ["Amazing grace", "How sweet the sound", "How sweet the sound",
        "My chains are gone", "My chains are gone", "My chains are gone"]);
    const long = parse(Array.from({ length: 8 }, (_, i) => `line ${i}`).join("\n"));
    assert.deepStrictEqual(slides(long).map((x) => x.length), [4, 4], "over six lines: two even slides");
    const timed = timeline(parse("{tempo: 100}\n| G | C |\n\n[Verse]\nA[G]maz[C]ing\n(Echo)\n\ngrace\nx2\n> Verse"));
    assert.deepStrictEqual(clockGroups(timed).map((x) => [x.first, x.last, x.lines]),
        [[0, 0, []], [1, 2, ["Amazing", "(Echo)"]], [3, 3, ["grace"]], [4, 4, ["grace"]], [5, 6, ["Amazing", "(Echo)"]], [7, 7, ["grace"]], [8, 8, ["grace"]]]);

    // slides (scripts/pptx.js): a zip whose parts are all there, one title and one blank slide around each song
    const { pptx, fit } = require("../scripts/pptx.js");
    const file = Buffer.from(pptx([{ title: "A & B", artist: "C", credits: "D", slides: slides(chart) }]));
    assert.strictEqual(file.readUInt32LE(0), 0x04034b50);
    assert.strictEqual(file.readUInt16LE(file.length - 12), 9 + 2 * 8, "9 fixed parts, then a slide and its rels for each of 8");
    assert.ok(file.includes("A &amp; B") && !file.includes("A & B"), "text is escaped");
    assert.strictEqual(fit([["x".repeat(20)]]), 54);
    assert.ok(fit([["x".repeat(60)]]) < 30, "a long line gets smaller type");
}

// pitch shifter (scripts/pitch.js): a 440 Hz sine two semitones up comes out at 494 Hz, as loud, with no gaps
{
    const { PitchShifter } = require("../scripts/pitch.js");
    const rate = 44100, ratio = 2 ** (2 / 12), shifter = new PitchShifter(rate, 2);
    const out = new Float32Array(rate * 3);
    for (let at = 0; at + 128 <= out.length; at += 128) {
        const block = Float32Array.from({ length: 128 }, (_, i) => 0.5 * Math.sin(2 * Math.PI * 440 * (at + i) / rate));
        const outs = [new Float32Array(128), new Float32Array(128)];
        shifter.process([block, block], outs, ratio);
        out.set(outs[0], at);
    }
    const last = out.subarray(rate, rate * 3 - 128);   // past the start-up delay
    let crossings = 0, peak = 0, jump = 0;
    for (let i = 1; i < last.length; i++) {
        if (last[i - 1] < 0 && last[i] >= 0) crossings++;
        peak = Math.max(peak, Math.abs(last[i]));
        jump = Math.max(jump, Math.abs(last[i] - last[i - 1]));
    }
    assert.ok(Math.abs(crossings / (last.length / rate) - 440 * ratio) < 1, "pitch moved by the ratio");
    assert.ok(peak > 0.48 && peak < 0.52, "level kept");
    assert.ok(jump < 0.05, "no clicks at the joins");
}

console.log("ok");
