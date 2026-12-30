// Backing track: plays a chart's iSing recording, joined from its stems, in the key
// picked on the chart. A chart has one when audio/tracks/<Name>.json exists
// (tools/ising2audio.py writes them). The audio is never on the public site: it comes
// from the folder picked on this computer (scripts/audiofolder.js), else from audio/
// beside the site when a local server has it.
//
// The track lists every .ogg with the second it starts at. All of them are decoded up
// front and started on the audio clock, so the joins are sample-exact; files overlap
// at a join and are simply summed. Band, guitar and vocal each have a level. Key and
// tempo are one trick: the files play faster or slower by the arrangement's tempo
// change, which moves the pitch too, and scripts/pitch.js then moves the pitch to
// where the key wants it without touching the speed again.
(() => {
    const song = document.getElementById("song");
    const menu = document.querySelector(".pure-menu-list");
    if (!song || !menu) return;

    const HERE = document.currentScript.src;
    const INDEX = { C: 0, "B#": 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, Fb: 4, F: 5, "E#": 5,
        "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11, Cb: 11 };
    const STEMS = [["band", "Band"], ["guitar", "Guitar"], ["vocal", "Vocals"]];
    const LOADS = 4;   // files fetched and decoded at once

    const folders = globalThis.AudioFolder;
    let track = null;       // the parsed .json for this chart, or null
    let folder = null;      // the picked audio folder the track came from; null when it came over HTTP
    let locked = false;     // a folder is picked but this session has not been allowed to read it yet
    let ctx, mix, shifter, shifterReady;
    const stems = {};       // name -> GainNode
    let buffers = new Map(), loaded = false, length = 0;
    let sources = [], playing = false, pos = 0, t0 = 0;
    let generation = 0;     // bumped on every song change, so a slow load can't land on the next song

    /* ---------- controls ---------- */

    const el = (tag, props = {}, ...kids) => {
        const node = Object.assign(document.createElement(tag), props);
        node.append(...kids);
        return node;
    };
    const play = el("button", { type: "button", id: "track-play", title: "Play / pause", disabled: true }, "▶");
    const clock = el("span", { id: "track-time" }, "0:00");
    const seek = el("input", { type: "range", id: "track-seek", min: 0, max: 1, step: 0.1, value: 0, title: "Position" });
    const sections = el("select", { id: "track-section", title: "Jump to a section" });
    const status = el("span", { id: "track-status" });
    const close = el("button", { type: "button", id: "track-close", title: "Stop and close" }, "✕");
    const levels = (() => {
        try { return JSON.parse(localStorage.getItem("track:levels")) || {}; } catch { return {}; }
    })();
    const sliders = STEMS.map(([name, label]) => {
        const input = el("input", { type: "range", min: 0, max: 100, value: levels[name] ?? 100, title: `${label} level` });
        input.addEventListener("input", () => {
            levels[name] = Number(input.value);
            if (stems[name]) stems[name].gain.value = levels[name] / 100;
            try { localStorage.setItem("track:levels", JSON.stringify(levels)); } catch { /* not remembered */ }
        });
        return el("label", {}, label, input);
    });
    const bar = el("div", { id: "track", hidden: true }, play, clock, seek, sections, ...sliders, status, close);
    document.body.append(bar);

    const link = el("a", { className: "pure-menu-link", href: "#", textContent: "Backing track" });
    const item = el("li", { className: "pure-menu-item", hidden: true }, link);
    menu.append(item);

    const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

    /* ---------- key and tempo ---------- */

    // Semitones from the recording to the key showing on the chart, by the shorter way round.
    function semitones() {
        const picked = document.getElementById("key")?.value;
        const root = (key) => INDEX[/^[A-G][#b]?/.exec(key || "")?.[0]];
        let n = track.pitch;
        if (root(picked) !== undefined && root(track.chartKey) !== undefined) n += root(picked) - root(track.chartKey);
        n = ((n % 12) + 12) % 12;
        return n >= 6 ? n - 12 : n;
    }
    const rate = () => 1 + (track.tempo || 0) / 100;

    async function tune() {
        if (!track || !ctx) return;
        const mine = generation, n = semitones();
        const ratio = 2 ** (n / 12) / rate();
        let note = "";
        if (Math.abs(ratio - 1) > 1e-6 && !shifter) {
            if (ctx.audioWorklet) {
                shifterReady ||= ctx.audioWorklet.addModule(new URL("pitch.js", HERE));
                try {
                    await shifterReady;
                    shifter ||= new AudioWorkletNode(ctx, "pitch-shifter", { outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit" });
                    shifter.connect(ctx.destination);
                } catch (err) {
                    console.error(err);
                }
            }
            if (!shifter) note = " — this browser can't change key here (needs localhost or https), playing as recorded";
            if (mine !== generation) return;
        }
        mix.disconnect();
        if (shifter && Math.abs(ratio - 1) > 1e-6) {
            shifter.parameters.get("ratio").value = ratio;
            mix.connect(shifter);
        } else {
            mix.connect(ctx.destination);   // nothing to change: skip the shifter and its delay
        }
        const key = document.getElementById("key")?.value || track.chartKey || track.recordedKey;
        const parts = [`Key ${key}`];
        if (n) parts.push(`recorded in ${track.recordedKey}, ${n > 0 ? "+" : "−"}${Math.abs(n)}`);
        if (track.tempo) parts.push(`tempo ${track.tempo > 0 ? "+" : "−"}${Math.abs(track.tempo)}%`);
        status.textContent = parts.join(" · ") + note;
    }

    /* ---------- loading ---------- */

    // Some of the files hold their whole Ogg stream twice over. Keep the first: a decoder
    // given both plays the section twice, or refuses the file.
    function firstStream(bytes) {
        const b = new Uint8Array(bytes);
        for (let i = 4; i + 6 < b.length; i++) {
            if (b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53 && (b[i + 5] & 2)) return bytes.slice(0, i);
        }
        return bytes;
    }

    function graph() {
        if (ctx) return;
        try { ctx = new AudioContext({ sampleRate: 44100 }); } catch { ctx = new AudioContext(); }   // the files' own rate, if allowed
        mix = ctx.createGain();
        for (const [name] of STEMS) {
            stems[name] = ctx.createGain();
            stems[name].gain.value = (levels[name] ?? 100) / 100;
            stems[name].connect(mix);
        }
        mix.connect(ctx.destination);
    }

    async function loadAudio() {
        if (loaded || !track) return;
        graph();
        const mine = generation, mineTrack = track;
        const files = [...new Set(track.clips.map((c) => c.file))];
        let next = 0, done = 0;
        const worker = async () => {
            while (next < files.length && mine === generation) {
                const file = files[next++];
                let bytes;
                if (folder) {
                    const found = await folders.read(folder, mineTrack.dir, file);
                    if (!found) throw new Error(`${mineTrack.dir}/${file} is not in the audio folder`);
                    bytes = await found.arrayBuffer();
                } else {
                    const res = await fetch(new URL(`../audio/${encodeURIComponent(mineTrack.dir)}/${encodeURIComponent(file)}`, HERE));
                    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
                    bytes = await res.arrayBuffer();
                }
                const buffer = await ctx.decodeAudioData(firstStream(bytes));
                if (mine !== generation) return;
                buffers.set(file, buffer);
                status.textContent = `Loading ${++done} / ${files.length}`;
            }
        };
        status.textContent = `Loading 0 / ${files.length}`;
        try {
            await Promise.all(Array.from({ length: LOADS }, worker));
        } catch (err) {
            if (mine === generation) status.textContent = `Could not load the audio (${err.message})`;
            return;
        }
        if (mine !== generation) return;
        length = Math.max(track.length, ...track.clips.map((c) => c.at + buffers.get(c.file).duration));
        seek.max = length;
        loaded = true;
        await tune();
        if (mine !== generation) return;
        play.disabled = false;
        show();
    }

    /* ---------- transport ---------- */

    const position = () => (playing ? Math.max(0, (ctx.currentTime - t0) * rate()) : pos);

    function start() {
        if (!loaded || playing) return;
        ctx.resume();
        const r = rate(), now = ctx.currentTime + 0.06;
        t0 = now - pos / r;
        for (const clip of track.clips) {
            const buffer = buffers.get(clip.file);
            if (clip.at + buffer.duration <= pos) continue;
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.playbackRate.value = r;
            let out = stems[clip.stem];
            if (clip.gain !== undefined) {
                const gain = ctx.createGain();
                gain.gain.value = clip.gain;
                gain.connect(out);
                out = gain;
            }
            src.connect(out);
            if (clip.at >= pos) src.start(t0 + clip.at / r);
            else src.start(now, pos - clip.at);
            sources.push(src);
        }
        playing = true;
        play.textContent = "‖";
    }

    function pause() {
        if (!playing) return;
        pos = Math.min(position(), length);
        playing = false;
        for (const src of sources.splice(0)) {
            try { src.stop(); } catch { /* never started */ }
            src.disconnect();
        }
        play.textContent = "▶";
    }

    function jump(to) {
        const was = playing;
        pause();
        pos = Math.max(0, Math.min(to, length));
        if (was) start();
        show();
    }

    let dragging = false;
    function show() {
        const p = position();
        if (playing && p >= length) {
            pause();
            pos = 0;
            return show();
        }
        if (!dragging) seek.value = p;
        clock.textContent = `${mmss(dragging ? Number(seek.value) : p)} / ${mmss(length)}`;
        if (track && document.activeElement !== sections) {
            sections.selectedIndex = Math.max(0, track.sections.findLastIndex((s) => s.at <= p + 0.05));
        }
    }
    setInterval(() => { if (playing) show(); }, 200);

    play.addEventListener("click", () => {
        if (playing) pause();
        else start();
        play.blur();   // space belongs to Pages and Autoscroll, not to this button
    });
    seek.addEventListener("input", () => { dragging = true; show(); });
    seek.addEventListener("change", () => { dragging = false; jump(Number(seek.value)); seek.blur(); });
    sections.addEventListener("change", () => { jump(track.sections[sections.selectedIndex].at); sections.blur(); });
    document.addEventListener("change", (e) => { if (e.target.id === "key") tune(); });

    /* ---------- open, close, song change ---------- */

    function open() {
        bar.hidden = false;
        document.body.classList.add("track");
        sections.replaceChildren(...track.sections.map((s) => new Option(s.name)));
        loadAudio();
    }
    function shut() {
        pause();
        bar.hidden = true;
        document.body.classList.remove("track");
    }
    link.addEventListener("click", async (e) => {
        e.preventDefault();
        if (!track && locked) await find(true);   // the click is what lets the browser ask for the folder
        if (!track) return;
        if (bar.hidden) open();
        else shut();
    });
    close.addEventListener("click", shut);

    // This chart's track: from the picked folder if there is one and we may read it,
    // else from audio/ beside the site.
    async function lookup(name, ask) {
        if (!/^[\w-]+$/.test(name)) return {};
        let locked = false;
        const handle = await folders?.get();
        if (handle) {
            try {
                if (await folders.allowed(handle, ask)) {
                    const file = await folders.read(handle, "tracks", `${name}.json`);
                    if (file) return { track: JSON.parse(await file.text()), folder: handle };
                } else {
                    locked = true;
                }
            } catch (err) {
                console.error(err);
            }
        }
        try {
            const res = await fetch(new URL(`../audio/tracks/${name}.json`, HERE), { cache: "no-cache" });
            if (res.ok) return { track: await res.json(), folder: null };
        } catch { /* no track: the usual case on the public site */ }
        return { locked };
    }

    async function find(ask) {
        const mine = ++generation;
        pause();
        track = folder = null;
        buffers = new Map();
        loaded = false;
        pos = length = 0;
        play.disabled = true;
        status.textContent = "";
        const found = await lookup(new URLSearchParams(location.search).get("s") || "", ask);
        if (mine !== generation) return;
        track = found.track || null;
        folder = found.folder || null;
        locked = !!found.locked;
        item.hidden = !track && !locked;   // locked: the link stays, and a click on it asks
        if (!track) shut();
        else if (!bar.hidden) open();   // the bar stays up through a playlist
        show();
    }

    // song.js fires this after every load, Prev/Next included.
    document.addEventListener("songchange", () => find(false));
})();
