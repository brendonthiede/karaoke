// Changes the pitch of live audio without changing its speed, for scripts/track.js.
// An AudioWorklet module: track.js loads it with audioWorklet.addModule().
//
// Two steps. Stretch the sound in time by the pitch ratio without touching its pitch,
// by laying ~80 ms pieces of the input end to end, each started where it best lines up
// with the tail of the one before (the search is what keeps a held note from warbling).
// Then read the stretched sound back faster or slower by the same ratio, which undoes
// the stretch and moves the pitch. Input and output run at the same rate, about a tenth
// of a second apart.
(() => {
    const SEQUENCE = 0.082, SEEK = 0.022, OVERLAP = 0.012;   // seconds: piece, search range, crossfade
    const PRIME = 4;   // blocks of output held back at the start, so a late piece never leaves a gap

    class Fifo {
        constructor(channels, capacity) {
            this.data = Array.from({ length: channels }, () => new Float32Array(capacity));
            this.length = 0;
        }
        room(n) {
            if (this.length + n <= this.data[0].length) return;
            this.data = this.data.map((old) => {
                const grown = new Float32Array((this.length + n) * 2);
                grown.set(old.subarray(0, this.length));
                return grown;
            });
        }
        drop(n) {
            for (const d of this.data) d.copyWithin(0, n, this.length);
            this.length -= n;
        }
    }

    class PitchShifter {
        constructor(sampleRate, channels = 2) {
            this.channels = channels;
            this.seq = Math.round(SEQUENCE * sampleRate);
            this.seek = Math.round(SEEK * sampleRate);
            this.overlap = Math.round(OVERLAP * sampleRate);
            // The last row of each is the channels summed: what the search listens to.
            this.input = new Fifo(channels + 1, 4 * (this.seq + this.seek));
            this.tail = new Fifo(channels + 1, this.overlap);    // what would have followed the last piece
            this.stretched = new Fifo(channels, 8 * this.seq);
            this.skip = 0;      // fraction of an input sample owed to the next piece
            this.read = 1;      // position in `stretched`, fractional; one sample of history before it
            this.wait = PRIME;
        }

        // Where in the search range the input best continues the previous piece.
        best() {
            const mono = this.input.data[this.channels], ref = this.tail.data[this.channels];
            const n = this.overlap;
            let at = 0, top = -Infinity, energy = 0;
            for (let i = 0; i < n; i++) energy += mono[i] * mono[i];
            for (let o = 0; o < this.seek; o++) {
                let sum = 0;
                for (let i = 0; i < n; i++) sum += ref[i] * mono[o + i];
                const score = sum / Math.sqrt(energy + 1e-9);
                if (score > top) top = score, at = o;
                energy += mono[o + n] * mono[o + n] - mono[o] * mono[o];
            }
            return at;
        }

        // One piece of input onto the end of `stretched`.
        piece(ratio) {
            const { seq, overlap, input, tail, stretched } = this;
            const o = tail.length ? this.best() : 0;
            const body = seq - 2 * overlap;
            stretched.room(seq - overlap);
            for (let c = 0; c <= this.channels; c++) {
                const src = input.data[c];
                if (c < this.channels) {
                    const dst = stretched.data[c], prev = tail.data[c];
                    let w = stretched.length;
                    for (let i = 0; i < overlap; i++) {
                        const f = tail.length ? i / overlap : 1;
                        dst[w++] = prev[i] * (1 - f) + src[o + i] * f;
                    }
                    dst.set(src.subarray(o + overlap, o + overlap + body), w);
                }
                tail.data[c].set(src.subarray(o + overlap + body, o + seq));
            }
            tail.length = overlap;
            stretched.length += seq - overlap;
            const owed = (seq - overlap) / ratio + this.skip;
            const n = Math.min(Math.floor(owed), input.length);
            this.skip = owed - Math.floor(owed);
            input.drop(n);
        }

        // `ins` and `outs` are one Float32Array per channel, the same length. ratio 2^(1/12) is a semitone up.
        process(ins, outs, ratio) {
            const frames = outs[0].length, { input, stretched } = this;
            input.room(frames);
            const mono = input.data[this.channels];
            mono.fill(0, input.length, input.length + frames);
            for (let c = 0; c < this.channels; c++) {
                const src = ins[c] || ins[0];
                if (!src) {
                    input.data[c].fill(0, input.length, input.length + frames);
                    continue;
                }
                input.data[c].set(src, input.length);
                for (let i = 0; i < frames; i++) mono[input.length + i] += src[i];
            }
            input.length += frames;
            while (input.length >= this.seq + this.seek + this.overlap) this.piece(ratio);

            const need = Math.floor(this.read + (frames - 1) * ratio) + 3;
            if (stretched.length < need || this.wait > 0) {
                if (stretched.length >= need) this.wait--;
                for (const out of outs) out.fill(0);
                return;
            }
            let pos = this.read;
            for (let c = 0; c < outs.length; c++) {
                const src = stretched.data[Math.min(c, this.channels - 1)], out = outs[c];
                pos = this.read;
                for (let i = 0; i < frames; i++, pos += ratio) {
                    const k = Math.floor(pos), f = pos - k;
                    const y0 = src[k - 1], y1 = src[k], y2 = src[k + 1], y3 = src[k + 2];
                    // Four-point Hermite: smooth enough that the resampling adds no audible grit.
                    const c1 = 0.5 * (y2 - y0), c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3, c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
                    out[i] = ((c3 * f + c2) * f + c1) * f + y1;
                }
            }
            const used = Math.floor(pos) - 1;
            stretched.drop(used);
            this.read = pos - used;
        }
    }

    if (typeof registerProcessor === "function") {
        registerProcessor("pitch-shifter", class extends AudioWorkletProcessor {
            static get parameterDescriptors() {
                return [{ name: "ratio", defaultValue: 1, minValue: 0.5, maxValue: 2, automationRate: "k-rate" }];
            }
            constructor() {
                super();
                this.shifter = new PitchShifter(sampleRate, 2);
            }
            process(inputs, outputs, parameters) {
                this.shifter.process(inputs[0], outputs[0], parameters.ratio[0]);
                return true;
            }
        });
    }
    if (typeof module !== "undefined") module.exports = { PitchShifter };
})();
