// Clickable column headers: a click sorts the table by that column A-Z, a second Z-A, a third
// puts the rows back in the order the page lists them. Rows of every <tbody> are sorted as one
// list (into the last <tbody>), so hide rows, not a <tbody>. Empty and "—" cells sort last.
// The stripes are ours too (tr.odd), counted over the rows that show: call restripe() after hiding any.
(() => {
    const table = document.querySelector("table.pure-table");
    const rows = [...table.querySelectorAll("tbody tr")];
    const body = table.tBodies[table.tBodies.length - 1];
    const heads = [...table.tHead.rows[0].cells];
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const key = (row, col) => (row.cells[col]?.textContent ?? "").trim().replace(/^—$/, "");
    table.classList.remove("pure-table-striped");
    window.restripe = () => {
        let n = 0;
        for (const r of table.querySelectorAll("tbody tr")) if (!r.hidden) r.classList.toggle("odd", !(n++ % 2));
    };
    let at = -1, dir = 0;   // sorted column; 1 A-Z, -1 Z-A, 0 page order
    heads.forEach((th, col) => {
        const button = document.createElement("button");
        button.className = "sort";
        button.title = "Sort by this column";
        button.append(...th.childNodes);
        th.append(button);
        button.addEventListener("click", () => {
            dir = at !== col ? 1 : dir === 1 ? -1 : dir === -1 ? 0 : 1;
            at = col;
            const keys = new Map(rows.map((r) => [r, key(r, col)]));
            const sorted = dir ? [...rows].sort((a, b) => {
                const x = keys.get(a), y = keys.get(b);
                return !x - !y || dir * collator.compare(x, y);
            }) : rows;
            if (dir) body.append(...sorted);
            else for (const r of rows) r.home.append(r);
            restripe();
            heads.forEach((h, i) => h.setAttribute("aria-sort", i === col && dir ? (dir > 0 ? "ascending" : "descending") : "none"));
        });
    });
    for (const r of rows) r.home = r.parentElement;
    restripe();
})();
