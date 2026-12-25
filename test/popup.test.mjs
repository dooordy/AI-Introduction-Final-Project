import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const popup = new URL("../extension/popup.mjs", import.meta.url);

test("opens the library and closes the popup when the current tab has no video", async (t) => {
  const messages = [];
  const elements = new Map();
  const closed = [];
  globalThis.document = { getElementById: (id) => {
    if (!elements.has(id)) elements.set(id, { addEventListener() {}, classList: { toggle() {} } });
    return elements.get(id);
  } };
  globalThis.window = { close: () => closed.push(true) };
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 4, url: "https://www.youtube.com/feed/subscriptions" }] },
    runtime: { sendMessage: async (message) => { messages.push(message); return { ok: true }; } }
  };
  t.after(() => { delete globalThis.document; delete globalThis.window; delete globalThis.chrome; });
  await import(popup);
  assert.deepEqual(messages, [{ type: "open" }]);
  assert.equal(closed.length, 1);
});

test("keeps the summary action available on a video page and shows recovery only if reading fails", async (t) => {
  const id = "Abcdef12345";
  const elements = new Map();
  let subtitlesAvailable = true;
  const messages = [];
  const get = (name) => {
    if (!elements.has(name)) elements.set(name, Object.assign(new EventTarget(), {
      classList: { toggle() {} }, hidden: true
    }));
    return elements.get(name);
  };
  globalThis.document = { getElementById: get };
  globalThis.window = { close() { assert.fail("A video page should stay in the popup"); } };
  globalThis.chrome = {
    tabs: { query: async () => [{ id: 4, url: "https://www.youtube.com/watch?v=" + id, title: "片一 - YouTube" }] },
    runtime: { sendMessage: async (message) => { messages.push(message); return { error: "測試中" }; } },
    scripting: { executeScript: async ({ func }) => [{
      result: func.name === "readPublishedDate" ? null : subtitlesAvailable
        ? { status: "ok", source: "youtube", id, title: "片一", duration: 10, segments: [{ time: 0, text: "測試字幕" }] }
        : { status: "no-cc" }
    }] }
  };
  t.after(() => { delete globalThis.document; delete globalThis.window; delete globalThis.chrome; });
  await import(new URL("?video", popup));
  assert.equal(get("summarize").disabled, false);
  assert.equal(get("recovery").hidden, true);
  subtitlesAvailable = false;
  elements.clear();
  await import(new URL("?no-captions", popup));
  assert.equal(get("summarize").disabled, true);
  assert.equal(get("recovery").hidden, false);
  assert.equal(get("capture").hidden, false);
  assert.equal(get("manual").hidden, false);
  assert.equal(elements.has("transcribe"), false);
  assert.doesNotMatch(await readFile(new URL("popup.html", popup), "utf8"), /id="transcribe"/);
  assert.deepEqual(messages, []);
});
