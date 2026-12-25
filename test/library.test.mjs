
import test from "node:test";
import assert from "node:assert/strict";
import { migrateStudy, prepareRequest, finishRequest } from "../extension/library.mjs";
import { readPlayerCaptions } from "../extension/captions.mjs";

test("moves legacy summaries and questions into their video and hides known test sessions", () => {
  const legacy = { thread: "old-thread", entries: [
    { role: "user", text: "整理影片｜Git Explained in 100 Seconds" },
    { role: "assistant", text: "test note" },
    { role: "user", text: "test question" },
    { role: "assistant", text: "test answer" },
    { role: "user", text: "整理影片｜我的正片" },
    { role: "assistant", text: "# 正片重點\n[0:12](https://www.youtube.com/watch?v=Abcdef12345&t=12)" },
    { role: "user", text: "這一點怎麼理解？" },
    { role: "assistant", text: "正片回答" },
    { role: "user", text: "重載驗收：第一支短片做什麼？" },
    { role: "assistant", text: "test answer" },
    { role: "user", text: "整理影片｜尚未成功的影片" }
  ] };
  const library = migrateStudy(legacy);
  assert.equal(library.thread, "old-thread");
  assert.equal(library.videos.length, 1);
  assert.deepEqual(library.videos[0].questions, [{ question: "這一點怎麼理解？", answer: "正片回答" }]);
  assert.equal(library.videos[0].id, "Abcdef12345");
  assert.equal(library.videos[0].publishedAt, null);
  assert.equal(library.videos[0].requestedAt, null);
  assert.equal(legacy.entries.length, 11);
});

test("keeps each video and its dates distinct and files follow-ups under the selected video", () => {
  const library = migrateStudy();
  const requestedAt = "2026-12-14T03:00:00.000Z";
  for (const [id, title] of [["Abcdef12345", "第一部"], ["Bbcdef12345", "第二部"]]) {
    const job = prepareRequest(library, { type: "summarize", text: "製作指令", video: { id, title, publishedAt: "2025-06-01" } }, requestedAt);
    finishRequest(library, job, { result: title + "摘要", thread: "shared-thread" });
  }
  const job = prepareRequest(library, { type: "ask", key: "Abcdef12345", text: "第一部的結論？" }, requestedAt);
  assert.match(job.prompt, /第一部/);
  finishRequest(library, job, { result: "第一部回答", thread: "shared-thread" });
  assert.equal(library.videos[0].publishedAt, "2025-06-01");
  assert.equal(library.videos[0].requestedAt, requestedAt);
  assert.deepEqual(library.videos[0].questions, [{ question: "第一部的結論？", answer: "第一部回答" }]);
  assert.deepEqual(library.videos[1].questions, []);
  assert.doesNotMatch(JSON.stringify(library), /製作指令/);
});

test("reads player-provided CC for the current video and preserves words and timestamps", async (t) => {
  const id = "Abcdef12345";
  const player = { getPlayerResponse: () => ({
    videoDetails: { videoId: id, title: "CC 測試", lengthSeconds: "71" },
    microformat: { playerMicroformatRenderer: { publishDate: "2026-06-18T10:00:00+08:00" } },
    captions: { playerCaptionsTracklistRenderer: { captionTracks: [
      { baseUrl: "https://www.youtube.com/api/timedtext?v=" + id, languageCode: "en" }
    ] } }
  }) };
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(new URL(url).pathname, "/api/timedtext");
    return new Response(JSON.stringify({ events: [
      { tStartMs: 1250, segs: [{ utf8: "Hello" }, { utf8: " world" }] },
      { tStartMs: 2000, segs: [{ utf8: "\n" }] }
    ] }));
  });
  const globals = {
    location: new URL("https://www.youtube.com/watch?v=" + id),
    document: { querySelector: (selector) => selector === "#movie_player" ? player : null }
  };
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => delete globalThis[name]);
  }
  const result = await readPlayerCaptions(id);
  assert.equal(result.source, "cc");
  assert.equal(result.publishedAt, "2026-06-18");
  assert.deepEqual(result.segments, [{ time: 1.25, text: "Hello world" }]);
  assert.equal((await readPlayerCaptions("Bbcdef12345")).status, "video-changed");
});

test("reads an exact publication date when the transcript is available but the DOM metadata is absent", async () => {
  const { readPublishedDate } = await import("../extension/published-date.mjs");
  const { runInNewContext } = await import("node:vm");
  const id = "Abcdef12345";
  const response = (key, publishDate) => ({
    videoDetails: { videoId: key },
    microformat: { playerMicroformatRenderer: { publishDate, uploadDate: "2025-04-01" } }
  });
  const read = (options = {}) => runInNewContext("(" + readPublishedDate.toString() + ")(videoId)", {
    URL, videoId: id, location: new URL("https://www.youtube.com/watch?v=" + (options.pageId ?? id)),
    ytInitialPlayerResponse: options.initial,
    document: {
      querySelector: (selector) => selector === "#movie_player" && options.player
        ? { getPlayerResponse: () => options.player } : null,
      querySelectorAll: (selector) => selector.includes("#description-inline-expander") && options.label
        ? [{ textContent: options.label }] : []
    }
  });
  assert.equal(read({ player: response(id, "2026-12-14T21:00:00-08:00") }), "2026-12-14");
  assert.equal(read({ initial: response(id, "2026-12-15") }), "2026-12-15");
  assert.equal(read({ initial: response("Bbcdef12345", "2026-12-15") }), null);
  assert.equal(read({ player: response(id, "2026-12-15"), pageId: "Bbcdef12345" }), null);
  assert.equal(read({ label: "觀看次數：2,900 次　2026年12月15日" }), "2026-12-15");
  assert.equal(read({ label: "Premiered Dec 15, 2026" }), "2026-12-15");
  assert.equal(read({ label: "3 天前" }), null);
  assert.equal(read({ label: "2026年2月31日" }), null);
});
