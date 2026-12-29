// A chart with the chords taken out, a screen of lyrics at a time: the blocks a blank
// line separates in the .cho, in play order. Two users: the .pptx export on index.html
// (scripts/pptx.js) and the projector page tabs/lyrics.html, which shows the block the
// room's leader is on. Pure functions first; the page itself is at the bottom.
(() => {
    const node = typeof module !== "undefined";
    const { rhythm, parse } = node ? require("./song.js") : globalThis.Song;
    const Timeline = node ? require("./timeline.js") : globalThis.Timeline;

    const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const clean = (s) => s.replace(/[\s\u00a0]+/g, " ").trim();
    const MAX_LINES = 6;   // a longer block is split evenly over two slides
    const AHEAD = 2;       // beats: a following screen shows the next block this early
    // A line in parentheses is sung, an echo like `(We do)`, unless it reads like a note to the band.
    const NOTE = /^\(.*\)$/, BAND = /repeat|x\d|slow|chord|capp?ella|last line/i;
    const sung = (text) => text && !(NOTE.test(text) && BAND.test(text));

    // The chart's blocks as { section, lines, times, first, last }: `lines` are the lyrics
    // (none for an instrumental block), `times` is its `x2`, and first..last are the text
    // nodes the block takes in the chart song.js renders. A Pages leader publishes the text
    // node its block starts at (scripts/pages.js), so the count here has to match render()
    // in song.js: one node per section name, chord, stretch of lyric and <pre>.
    function groups({ blocks }) {
        const columns = [], sections = {};
        for (const b of blocks) {
            if (b.type === "directive") continue;
            if (b.type === "section" || b.type === "repeat" || b.type === "break" || !columns.length) {
                columns.push({ header: b.type === "section" || b.type === "repeat" ? b : null, items: [] });
                if (b.type === "section") sections[slug(b.name)] ??= columns.at(-1).items;
                if (b.type !== "blank" && b.type !== "pre" && b.type !== "line") continue;
            }
            columns.at(-1).items.push(b);
        }

        const out = [];
        let n = 0, g = null, section = null;
        const take = (count) => {
            if (!count) return;
            if (!g) out.push((g = { section, lines: [], times: 1, first: n }));
            n += count;
            g.last = n - 1;
            g.bare = false;
        };
        for (const { header, items } of columns) {
            g = null;
            section = header?.name ?? header?.label ?? null;
            if (header) {
                take(1);
                g.bare = true;   // a section name joins the block under it
            }
            // A repeat is its section written out again (less the blank lines that end it),
            // then whatever follows it.
            const again = header?.type === "repeat" ? sections[slug(header.target)] ?? [] : [];
            const body = [...again.slice(0, again.findLastIndex((b) => b.type !== "blank") + 1), ...items];
            for (const it of body) {
                if (it.type === "blank") {
                    if (!g?.bare) g = null;
                } else if (it.type === "pre") {
                    let count = 0, plain = false;   // consecutive plain chord lines share one <pre>
                    for (const text of it.lines) {
                        const r = rhythm(text);
                        if (r) count += !!r.lead + !!r.tail + r.bars.flat().filter((b) => b.chord != null).length;
                        else if (!plain) count++;
                        plain = !r;
                    }
                    take(count);
                } else {
                    take(it.parts.filter((p) => p.chord || p.text.trim()).length);
                    const text = clean(it.parts.map((p) => (p.chord ? "" : p.text)).join(""));
                    const bare = !it.parts.some((p) => p.chord), times = bare && /^[xX](\d+)$/.exec(text);
                    if (times) g.times = Math.min(+times[1], 8);
                    else if (bare ? sung(text) : text) g.lines.push(text);
                }
            }
        }
        return out;
    }

    // The same blocks for a chart with {tempo}, from its timeline: first..last are event
    // indexes there, and repeats and `x2` are already written out.
    function clockGroups(tl) {
        const out = [];
        tl.events.forEach((e, i) => {
            if (!i || e.head || e.gap) out.push({ section: e.section, lines: [], times: 1, first: i });
            out.at(-1).last = i;
            if (e.kind === "lyric" ? clean(e.text) : e.kind === "direction" && sung(clean(e.text))) out.at(-1).lines.push(clean(e.text));
        });
        return out;
    }

    // One array of lines per slide, in play order.
    function slides(model) {
        const out = [];
        for (const g of groups(model)) {
            if (!g.lines.length) continue;
            const per = Math.ceil(g.lines.length / Math.ceil(g.lines.length / MAX_LINES));
            for (let t = 0; t < g.times; t++) {
                for (let i = 0; i < g.lines.length; i += per) out.push(g.lines.slice(i, i + per));
            }
        }
        return out;
    }

    const api = { groups, clockGroups, slides };
    if (node) module.exports = api;
    else globalThis.Lyrics = api;
    const stage = globalThis.document?.getElementById("lyrics");
    if (!stage) return;

    /* ---------- tabs/lyrics.html: the block the leader is on ---------- */

    const sync = globalThis.Sync;
    const title = document.getElementById("title"), credits = document.getElementById("credits");
    const note = document.getElementById("note");
    const el = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

    const charts = new Map();   // name → promise of its parsed chart
    const chart = (name) => {
        if (!charts.has(name)) {
            charts.set(name, fetch(`${name}.cho`, { cache: "no-cache" })
                .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
                .then(parse));
            charts.get(name).catch(() => charts.delete(name));   // asked for again on the next state
        }
        return charts.get(name);
    };

    // One type size for the whole song, so it does not jump from block to block: the
    // widest line and the tallest block both fit.
    let all = [], px = 0;
    function size() {
        const probe = el("div");
        probe.className = "probe";
        for (const g of all) if (g.lines.length) probe.append(block(g));
        probe.style.fontSize = "100px";
        stage.after(probe);
        const wide = Math.max(1, ...[...probe.children].map((b) => b.offsetWidth));
        const tall = Math.max(1, ...[...probe.children].map((b) => b.offsetHeight));
        probe.remove();
        px = 100 * Math.min((innerWidth * 0.92) / wide, (innerHeight * 0.84) / tall, innerHeight * 0.0014);
        stage.style.fontSize = `${px}px`;
    }
    const block = (g) => {
        const div = el("div");
        div.append(...g.lines.map((l) => el("p", l)));
        return div;
    };

    let st = null, model = null, tl = null, shown = null;
    function draw() {
        if (!model) return;
        let at;
        if (st.view === "pages") at = all.findIndex((g) => g.first <= st.line && st.line <= g.last);
        else {
            const playing = st.state === "playing";
            const pos = playing
                ? Math.min(Timeline.beatAt(tl, st.anchor.beat, (sync.now() - st.anchor.relayTime) * (st.tempoScale ?? 1)), tl.end)
                : st.anchor.beat;
            const i = tl.events.findLastIndex((e) => e.start <= pos + (playing ? AHEAD : 0));
            at = all.findIndex((g) => g.first <= i && i <= g.last);
        }
        if (at === shown) return;
        shown = at;
        // Before the first words (an intro, the count-in) the screen names the song; the
        // credits line stays up through the first block of lyrics.
        const first = all.findIndex((g) => g.lines.length);
        title.hidden = first >= 0 && at >= first;
        credits.hidden = first >= 0 && at > first;
        stage.replaceChildren(...(all[at]?.lines.length ? [block(all[at])] : []));
    }

    // Anyone with the room word can publish, so a state is checked before it is shown.
    const valid = (s) => /^[\w-]+$/.test(s?.song) && Array.isArray(s.playlist ?? []) && (s.view === "pages"
        ? Number.isInteger(s.line) && s.line >= 0
        : Number.isFinite(s.anchor?.relayTime) && Number.isFinite(s.anchor?.beat) && (s.tempoScale ?? 1) > 0);

    let prefetched = "";
    async function follow(state) {
        if (!valid(state)) return;
        st = state;
        if (state.playlist?.join() !== prefetched) {
            prefetched = state.playlist?.join() ?? "";
            for (const n of state.playlist ?? []) if (/^[\w-]+$/.test(n)) chart(n).catch(() => {});   // so a Wi-Fi drop mid-set still has the charts
        }
        let next;
        try {
            next = await chart(state.song);
        } catch (err) {
            if (st === state) note.textContent = `Could not load ${state.song}.cho (${err.message})`;
            return;
        }
        if (st !== state) return;   // a newer state came in while this chart loaded
        const clock = state.view !== "pages" && Timeline.timeline(next);
        if (state.view !== "pages" && !clock) return;   // a clock for a chart with no {tempo}
        const grouping = clock ? "clock" : "pages";
        if (next !== model || grouping !== stage.dataset.by) {
            model = next;
            tl = clock || null;
            all = tl ? clockGroups(tl) : groups(model);
            stage.dataset.by = grouping;
            shown = null;
            title.textContent = model.meta.title ?? state.song;
            credits.textContent = model.meta.credits ?? model.meta.artist ?? "";
            size();
        }
        note.textContent = "";
        draw();
    }

    if (!sync?.room) note.textContent = "No room set: type the band's room word on the home page first.";
    else {
        note.textContent = `Waiting for the leader in room "${sync.room}"…`;
        sync.onState(follow);
        if (sync.latest) follow(sync.latest);   // it can arrive while the scripts are still loading
        setInterval(() => { if (st && st.view !== "pages") draw(); }, 100);   // a playing clock moves on by itself
    }

    let pending;
    addEventListener("resize", () => {
        clearTimeout(pending);
        pending = setTimeout(() => { if (model) size(); }, 150);
    });
    // A projector wants the whole screen, and a browser only gives it on a tap or a key.
    const full = () => {
        const root = document.documentElement;
        if (document.fullscreenElement || document.webkitFullscreenElement) return;
        try { (root.requestFullscreen?.() ?? root.webkitRequestFullscreen?.())?.catch?.(() => {}); } catch { /* the page works without it */ }
    };
    addEventListener("click", full);
    addEventListener("keydown", (e) => { if (e.key === "f" || e.key === "Enter") full(); });
})();
