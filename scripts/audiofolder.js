// Where the backing-track audio is on this computer, when the site itself has none
// (the public site never does: the recordings are licensed and stay off the web).
// The band member picks their copy of the audio folder once, under the playlist on
// index.html; the browser keeps the folder's handle in IndexedDB and scripts/track.js
// reads the stems straight off the disk. Nothing is uploaded. Chrome and Edge on a
// computer only: Safari, Firefox and tablets have no folder picker.
(() => {
    const supported = "showDirectoryPicker" in window && "indexedDB" in window;

    const store = (mode, run) => new Promise((resolve, reject) => {
        const open = indexedDB.open("karaoke", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("kv");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const request = run(open.result.transaction("kv", mode).objectStore("kv"));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        };
    });

    // The chosen folder's handle, or null.
    const get = () => (supported ? store("readonly", (s) => s.get("audio")).then((h) => h || null, () => null) : Promise.resolve(null));

    // Opens the picker; needs a click. The audio folder is the one holding tracks/ and a folder per song.
    async function choose() {
        const handle = await window.showDirectoryPicker({ id: "audio", mode: "read" });
        try {
            await handle.getDirectoryHandle("tracks");
        } catch {
            throw new Error(`"${handle.name}" has no tracks folder in it. Pick the audio folder itself, the one that holds tracks and a folder for each song.`);
        }
        await store("readwrite", (s) => s.put(handle, "audio"));
        return handle;
    }

    // A new browser session may have to ask again; `ask` needs a click behind it.
    async function allowed(handle, ask) {
        if ((await handle.queryPermission({ mode: "read" })) === "granted") return true;
        return !!ask && (await handle.requestPermission({ mode: "read" })) === "granted";
    }

    // read(handle, "tracks", "Name.json") -> a File, or null when it (or the drive) is not there.
    async function read(handle, ...path) {
        try {
            let dir = handle;
            for (const part of path.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
            return await (await dir.getFileHandle(path.at(-1))).getFile();
        } catch (err) {
            if (err.name === "NotFoundError" || err.name === "TypeMismatchError") return null;
            throw err;
        }
    }

    globalThis.AudioFolder = { supported, get, choose, allowed, read };

    // index.html: a quiet button with the playlist's other tools.
    const editor = document.getElementById("playlist-editor");
    if (!editor || !supported) return;
    const button = document.createElement("button");
    button.className = "clear";
    button.title = "Where the backing-track audio is on this computer. It is played from there and never uploaded.";
    const label = (handle) => { button.textContent = handle ? `Audio folder: ${handle.name}` : "Audio folder…"; };
    label(null);
    get().then(label);
    button.addEventListener("click", async () => {
        try {
            label(await choose());
        } catch (err) {
            if (err.name !== "AbortError") alert(err.message);
        }
    });
    editor.append(button);
})();
