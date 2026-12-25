import assert from "node:assert/strict";
import { readFile, readdir, stat } from "node:fs/promises";
import vm from "node:vm";
import { test } from "node:test";
import { buildSummaryRequest, formatTime, getWatchVideoId, readManualTranscript, transcriptCoverage } from "../extension/summary.mjs";
import { readYouTubeTranscript } from "../extension/transcript.mjs";

const id = "dQw4w9WgXcQ";
const watch = `https://www.youtube.com/watch?v=${id}`;

function simulateTranscript({ layout, count, visibleCount, open = false, hasButton = true, switchAfter = Infinity, unreachable = false }) {
  let opened = open;
  let elapsed = 0;
  let top = 120;
  const height = 250;
  const rowHeight = 50;
  const tag = layout === "modern" ? "transcript-segment-view-model" : "ytd-transcript-segment-renderer";
  const location = { href: watch };
  const list = {
    parentElement: null,
    clientHeight: height,
    scrollHeight: count * rowHeight,
    get scrollTop() { return top; },
    isConnected: true,
    matches() { return false; },
    contains(node) { return node === this; },
    getBoundingClientRect() { return { top: 0 }; },
    scrollTo({ top: next }) { top = unreachable && next > height ? height : next; },
    querySelectorAll: () => getRows()
  };
  const getRows = () => {
    if (!opened) return [];
    const start = layout === "modern" ? Math.max(0, Math.floor(top / rowHeight) - 1) : 0;
    return Array.from({ length: Math.min(visibleCount, count - start) }, (_, index) => {
      const cue = start + index;
      const stamp = { textContent: formatTime(cue * 4), contains: (node) => node === timeSpan };
      const timeSpan = { textContent: stamp.textContent, contains: () => false };
      const text = { textContent: `第 ${cue + 1} 段 字幕`, contains: () => false };
      return {
        parentElement: list,
        textContent: `${stamp.textContent}${text.textContent}`,
        getClientRects: () => [1],
        getBoundingClientRect: () => ({ top: cue * rowHeight - top }),
        closest: () => list,
        matches: (selector) => selector === tag,
        querySelectorAll: () => [timeSpan, text],
        querySelector: (selector) => selector.includes("Timestamp") ? stamp : layout === "legacy" ? text : null
      };
    });
  };
  const button = {
    getClientRects: () => [1],
    getAttribute: () => "顯示轉錄稿",
    click: () => { opened = true; },
    textContent: "顯示轉錄稿"
  };
  const document = {
    title: "測試影片 - YouTube",
    body: {},
    querySelectorAll(selector) {
      if (selector.includes(tag)) return getRows();
      if (hasButton && selector.includes("#description button")) return [button];
      return [];
    },
    querySelector(selector) {
      if (selector.includes("ytd-watch-metadata")) return { textContent: "測試影片" };
      if (selector === "#movie_player") return { classList: { contains: () => false }, querySelector: () => ({ duration: count * 4 }) };
      return null;
    }
  };
  const sandbox = vm.createContext({
    URL,
    location,
    document,
    expectedId: id,
    performance: { now: () => elapsed },
    getComputedStyle: () => ({ visibility: "visible", overflowY: "auto" }),
    setTimeout(callback, delay) {
      elapsed += delay;
      if (elapsed > switchAfter) location.href = "https://www.youtube.com/watch?v=abcdefghijk";
      queueMicrotask(callback);
    }
  });
  const result = vm.runInContext(`(${readYouTubeTranscript.toString()})(expectedId)`, sandbox);
  return { result, getPosition: () => top };
}

test("opens a localized transcript control and reads 40 minutes of virtualized cues", async () => {
  const mock = simulateTranscript({ layout: "modern", count: 600, visibleCount: 11 });
  const result = await mock.result;
  assert.equal(result.status, "ok");
  assert.equal(result.partial, false);
  assert.equal(result.segments.length, 600);
  assert.equal(result.segments[0].time, 0);
  assert.equal(result.segments[299].text, "第 300 段 字幕");
  assert.equal(result.segments.at(-1).time, 2396);
  assert.equal(mock.getPosition(), 120);
  const prompt = buildSummaryRequest(result, "auto");
  assert.match(prompt, /│ \[39:56\] 第 600 段/);
  assert.match(prompt, /字幕首末時間：0:00–39:56/);
});

test("supports a seven-minute legacy transcript without duplicate captions", async () => {
  const mock = simulateTranscript({ layout: "legacy", count: 105, visibleCount: 105, open: true });
  const result = await mock.result;
  assert.equal(result.status, "ok");
  assert.equal(result.duration, 420);
  assert.equal(result.segments.length, 105);
  assert.match(buildSummaryRequest(result, "news"), /60–90 秒/);
});

test("marks interrupted and missing YouTube reads", async () => {
  const missing = await simulateTranscript({ layout: "modern", count: 0, visibleCount: 0, hasButton: false }).result;
  assert.equal(missing.status, "no-transcript");
  const interrupted = await simulateTranscript({ layout: "modern", count: 600, visibleCount: 11, switchAfter: 700 }).result;
  assert.equal(interrupted.status, "video-changed");
  const stuck = await simulateTranscript({ layout: "modern", count: 600, visibleCount: 11, unreachable: true }).result;
  assert.equal(stuck.status, "ok");
  assert.equal(stuck.partial, true);
  assert.match(buildSummaryRequest(stuck, "macro"), /可能有缺段/);
});

test("asks for source-grounded correction before flexible analysis", () => {
  const segments = readManualTranscript("無時間項目\n0:02\n實質力率，去年是 2.3%\n[33:42] 另一位來賓提出反例");
  assert.deepEqual(segments.map(({ time }) => time), [null, 2, 2022]);
  const data = { id, title: "測試訪談", duration: 2400, source: "manual", segments };
  const prompt = buildSummaryRequest(data, "auto");
  assert.ok(prompt.indexOf("第一階段｜逐字稿校對") < prompt.indexOf("第二階段｜摘要方式"));
  assert.match(prompt, /訪談可依問題與來賓觀點/);
  assert.match(prompt, /以上都是示例/);
  assert.match(prompt, /待確認/);
  assert.match(prompt, /字幕校對註記/);
  assert.match(prompt, /實質力率，去年是 2.3%/);
  assert.match(prompt, /\[33:42\] 另一位來賓提出反例/);
  assert.match(transcriptCoverage(data).notes.join(), /無法確認是否涵蓋全片/);
  assert.match(buildSummaryRequest(data, "macro"), /傳導路徑/);
  assert.match(buildSummaryRequest(data, "deep"), /能檢驗理解的題目/);
  assert.match(buildSummaryRequest(data, "tutorial"), /必要前置條件/);
});

test("validates watch URLs and manifest assets", async () => {
  assert.equal(getWatchVideoId(watch), id);
  assert.equal(getWatchVideoId(`https://www.youtube.com/live/${id}`), id);
  assert.equal(getWatchVideoId(`https://www.youtube.com.example.com/watch?v=${id}`), null);
  assert.equal(getWatchVideoId(`http://www.youtube.com/watch?v=${id}`), null);
  assert.equal(getWatchVideoId(`https://www.youtube.com/shorts/${id}`), null);
  const root = new URL("../extension/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage", "nativeMessaging"]);
  assert.equal(manifest.host_permissions, undefined);
  for (const file of [manifest.action.default_popup, manifest.background.service_worker, ...Object.values(manifest.icons)]) {
    assert.ok((await stat(new URL(file, root))).size);
  }
  assert.equal((await readdir(new URL("icons/", root))).length, 4);
});
