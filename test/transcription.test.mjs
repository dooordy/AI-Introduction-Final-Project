import test from "node:test";
import assert from "node:assert/strict";
import { prepareRequest, finishRequest } from "../extension/library.mjs";

const origin = "chrome-extension://example/";
const video = { id: "Abcdef12345", title: "無字幕的影片", duration: 120 };

test("offscreen recorder sends tab audio only to the local host and offsets transcript timestamps", async (t) => {
  let onCommand;
  let onNative;
  let elapsed = 0;
  let released = false;
  const sent = [];
  const track = Object.assign(new EventTarget(), { stop: () => { released = true; } });
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const globals = {
    chrome: { runtime: {
      id: "example", getURL: (path) => origin + path,
      onMessage: { addListener: (callback) => { onCommand = callback; } },
      sendMessage: async ({ type, tabId, videoId }) => {
        assert.deepEqual([type, tabId, videoId], ["playback", 4, video.id]);
        return { value: { time: 30 + elapsed / 1000, duration: 120, paused: false, rate: 1 } };
      },
      connect: ({ name }) => {
        assert.equal(name, "local-transcription");
        return {
        onMessage: { addListener: (callback) => { onNative = callback; } },
        onDisconnect: { addListener() {} }, disconnect() {},
        postMessage(message) {
          sent.push(message);
          if (message.type === "audio-start") queueMicrotask(() => onNative({ ready: true }));
          if (message.type === "audio-finish") {
            queueMicrotask(() => onNative({ segments: [{ time: 1.5, text: "本機轉錄文字" }] }));
          }
        }
        };
      }
    } },
    navigator: { mediaDevices: { getUserMedia: async ({ audio, video: captureVideo }) => {
      assert.equal(captureVideo, false);
      assert.equal(audio.mandatory.chromeMediaSourceId, "stream");
      return stream;
    } } },
    performance: { now: () => elapsed },
    AudioContext: class {
      createMediaStreamSource() { return { connect() {} }; }
      async resume() {}
      async close() {}
    },
    MediaRecorder: class extends EventTarget {
      start() { this.state = "recording"; }
      stop() {
        this.state = "inactive";
        this.dispatchEvent(Object.assign(new Event("dataavailable"), { data: new Blob(["test audio"]) }));
        this.dispatchEvent(new Event("stop"));
      }
    }
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  await import("../extension/transcription-offscreen.mjs");
  const command = (type, from, args = {}) => new Promise((resolve) => onCommand(
    { type, target: "transcription-recorder", id: "job", ...args }, { id: "example", url: origin + from }, resolve));
  assert.equal((await command("prepare", "background.mjs", { tabId: 4, video })).ok, true);
  assert.equal((await command("record", "background.mjs", { streamId: "stream" })).ok, true);
  elapsed = 5300;
  const page = "transcription.html?job=job";
  assert.equal((await command("status", page)).value.phase, "recording");
  await command("stop", page);
  await new Promise(setImmediate);
  assert.equal(released, true);
  assert.deepEqual(sent.map(({ type }) => type), ["audio-start", "audio-chunk", "audio-finish"]);
  assert.equal(Buffer.from(sent[1].data, "base64").toString(), "test audio");
  const result = (await command("status", page)).value;
  assert.deepEqual([result.phase, result.start, result.end, result.segments], ["done", 30, 35.3,
    [{ time: 31.5, text: "本機轉錄文字" }]]);
  await command("cancel", page);
  const discarded = (await command("status", page)).value;
  assert.equal(discarded.phase, "cancelled");
  assert.equal(discarded.segments, undefined);
});

test("the progress page waits until the user clicks summarize before sending a time-bounded transcript", async (t) => {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) elements.set(id, new EventTarget());
    return elements.get(id);
  };
  const sent = [];
  globalThis.document = { getElementById: get };
  Object.defineProperty(globalThis, "location", { value: { search: "?job=job" }, configurable: true });
  globalThis.chrome = { runtime: { sendMessage: async (message) => {
    sent.push(message);
    if (message.type !== "status") return { ok: true };
    return { ok: true, value: { phase: "done", video, start: 30, end: 35.3, segments: [{ time: 31.5, text: "一段語音" }] } };
  } } };
  t.after(() => { delete globalThis.document; delete globalThis.location; delete globalThis.chrome; });
  await import("../extension/transcription-page.mjs");
  assert.deepEqual(sent.map(({ type }) => type), ["status"]);
  assert.equal(get("range").textContent, "約 0:30–0:35");
  get("summarize").dispatchEvent(new Event("click"));
  await new Promise(setImmediate);
  assert.deepEqual(sent.map(({ type }) => type), ["status", "summarize", "cancel"]);
  assert.match(sent[1].text, /本機 AI 語音轉錄/);
  assert.match(sent[1].text, /0:30–0:35/);
  assert.match(sent[1].text, /\[0:31\] 一段語音/);
  const library = { videos: [] };
  const request = prepareRequest(library, sent[1], "2026-12-20");
  finishRequest(library, request, { thread: "thread", result: "摘要" });
  assert.equal(library.videos[0].source, "ai");
  assert.deepEqual(library.videos[0].coverage, { start: 30, end: 35.3 });
});
