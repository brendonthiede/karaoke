// Writes lyric slides as a PowerPoint file, to import into Proclaim: white on black,
// 16:9, a title slide (with the credits line) before each song and a blank one after.
// No library: a .pptx is a zip of small XML parts, stored here uncompressed.
// `pptx(songs)` takes [{ title, artist, credits, slides: [[line, …], …] }] and returns
// the file's bytes; slides come from scripts/lyrics.js.
(() => {
    const W = 12192000, H = 6858000, PT = 12700;   // slide size and one point, in EMU
    const MARGIN = 36 * PT;
    const MAX_PT = 54, MIN_PT = 24;
    const EM = 0.56, LEADING = 1.2;   // Arial: average glyph width and line height, in ems

    const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
    const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const TYPE = "application/vnd.openxmlformats-officedocument";
    const rels = (list) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
        .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join("")}</Relationships>`;

    // The largest size at which the song's longest line and tallest slide both fit: one
    // size for the whole song, so it does not jump from slide to slide.
    function fit(slides) {
        const chars = Math.max(1, ...slides.flat().map((l) => l.length)), lines = Math.max(1, ...slides.map((s) => s.length));
        const wide = (W - 2 * MARGIN) / PT / (chars * EM), tall = (H - 2 * MARGIN) / PT / (lines * LEADING);
        return Math.max(MIN_PT, Math.min(MAX_PT, Math.floor(wide), Math.floor(tall)));
    }

    const para = ({ text, pt, bold, color = "FFFFFF" }) => `<a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="en-US" sz="${pt * 100}"${bold ? ' b="1"' : ""} dirty="0">`
        + `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Arial"/><a:cs typeface="Arial"/></a:rPr><a:t>${esc(text)}</a:t></a:r></a:p>`;
    const box = (id, y, h, anchor, paras) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
        + `<p:spPr><a:xfrm><a:off x="${MARGIN}" y="${y}"/><a:ext cx="${W - 2 * MARGIN}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
        + `<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras.map(para).join("")}</p:txBody></p:sp>`;
    const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
    const slide = (shapes) => `${XML}<p:sld ${NS}><p:cSld><p:spTree>${TREE}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;

    function songSlides({ title, artist, credits, slides }) {
        const pt = fit(slides), body = H - 2 * MARGIN;
        const head = [{ text: title, pt: 48, bold: true }, ...(artist ? [{ text: artist, pt: 28, color: "BFBFBF" }] : [])];
        return [
            slide(box(2, MARGIN, body, "ctr", head) + (credits ? box(3, H - MARGIN - 60 * PT, 60 * PT, "b", [{ text: credits, pt: 14, color: "BFBFBF" }]) : "")),
            ...slides.map((lines) => slide(box(2, MARGIN, body, "ctr", lines.map((text) => ({ text, pt }))))),
            slide(""),
        ];
    }

    const fill3 = (tag, inner) => `<a:${tag}>${inner.repeat(3)}</a:${tag}>`;
    const SOLID = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
    const FONT = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
    const COLORS = { dk1: "000000", lt1: "FFFFFF", dk2: "44546A", lt2: "E7E6E6", accent1: "4472C4", accent2: "ED7D31", accent3: "A5A5A5",
        accent4: "FFC000", accent5: "5B9BD5", accent6: "70AD47", hlink: "0563C1", folHlink: "954F72" };
    const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lyrics"><a:themeElements>`
        + `<a:clrScheme name="Lyrics">${Object.entries(COLORS).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join("")}</a:clrScheme>`
        + `<a:fontScheme name="Lyrics"><a:majorFont>${FONT}</a:majorFont><a:minorFont>${FONT}</a:minorFont></a:fontScheme>`
        + `<a:fmtScheme name="Lyrics">${fill3("fillStyleLst", SOLID)}${fill3("lnStyleLst", `<a:ln w="6350">${SOLID}</a:ln>`)}`
        + `${fill3("effectStyleLst", "<a:effectStyle><a:effectLst/></a:effectStyle>")}${fill3("bgFillStyleLst", SOLID)}</a:fmtScheme></a:themeElements></a:theme>`;
    const MASTER = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="000000"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld>`
        + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>';
    const LAYOUT = `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

    /* ---------- zip ---------- */

    const CRC = Array.from({ length: 256 }, (_, n) => {
        for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
        return n >>> 0;
    });
    const crc32 = (bytes) => {
        let c = ~0;
        for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
        return ~c >>> 0;
    };
    // Stored, not deflated: the parts are a few kB of text.
    function zip(files) {
        const enc = new TextEncoder(), chunks = [], central = [];
        let offset = 0;
        const record = (sig, fields, tail) => {
            const head = new DataView(new ArrayBuffer(4 + 2 * fields.filter((f) => f[1] === 2).length + 4 * fields.filter((f) => f[1] === 4).length));
            head.setUint32(0, sig, true);
            let at = 4;
            for (const [value, width] of fields) {
                if (width === 2) head.setUint16(at, value, true);
                else head.setUint32(at, value, true);
                at += width;
            }
            return [new Uint8Array(head.buffer), ...tail];
        };
        for (const [path, text] of files) {
            const name = enc.encode(path), data = enc.encode(text);
            // version, flags (UTF-8 names), method, time, date (1980-01-01), crc, sizes, name and extra lengths
            const common = [[20, 2], [0x0800, 2], [0, 2], [0, 2], [0x21, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
            const local = record(0x04034b50, common, [name, data]);
            central.push(...record(0x02014b50, [[20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]], [name]));
            chunks.push(...local);
            offset += local.reduce((n, c) => n + c.length, 0);
        }
        const size = central.reduce((n, c) => n + c.length, 0);
        chunks.push(...central, ...record(0x06054b50, [[0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [offset, 4], [0, 2]], []));
        const out = new Uint8Array(offset + size + 22);
        let at = 0;
        for (const c of chunks) {
            out.set(c, at);
            at += c.length;
        }
        return out;
    }

    function pptx(songs) {
        const slides = songs.flatMap(songSlides);
        const part = (name, kind) => `<Override PartName="/ppt/${name}.xml" ContentType="${TYPE}.${kind}+xml"/>`;
        return zip([
            ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
                + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
                + part("presentation", "presentationml.presentation.main") + part("slideMasters/slideMaster1", "presentationml.slideMaster")
                + part("slideLayouts/slideLayout1", "presentationml.slideLayout") + part("theme/theme1", "theme")
                + slides.map((_, i) => part(`slides/slide${i + 1}`, "presentationml.slide")).join("") + "</Types>"],
            ["_rels/.rels", rels([["officeDocument", "ppt/presentation.xml"]])],
            ["ppt/presentation.xml", `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>`
                + `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst>`
                + `<p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="${H}" cy="9144000"/></p:presentation>`],
            ["ppt/_rels/presentation.xml.rels", rels([["slideMaster", "slideMasters/slideMaster1.xml"], ["theme", "theme/theme1.xml"],
                ...slides.map((_, i) => ["slide", `slides/slide${i + 1}.xml`])])],
            ["ppt/theme/theme1.xml", THEME],
            ["ppt/slideMasters/slideMaster1.xml", MASTER],
            ["ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["slideLayout", "../slideLayouts/slideLayout1.xml"], ["theme", "../theme/theme1.xml"]])],
            ["ppt/slideLayouts/slideLayout1.xml", LAYOUT],
            ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["slideMaster", "../slideMasters/slideMaster1.xml"]])],
            ...slides.flatMap((xml, i) => [[`ppt/slides/slide${i + 1}.xml`, xml],
                [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["slideLayout", "../slideLayouts/slideLayout1.xml"]])]]),
        ]);
    }

    const api = { pptx, fit };
    if (typeof module !== "undefined") module.exports = api;
    else globalThis.Pptx = api;
})();
