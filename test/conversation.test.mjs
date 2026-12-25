import test from "node:test";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";


const extension = new URL("../extension/", import.meta.url);
const uuid = "abc12345-1234-aaaa-bbbb-0123456789ab";
const extensionId = "a".repeat(32);

test("native host consumes Brave frames and resumes the exact prior Codex thread", async () => {
  const root = await mkdtemp(join(tmpdir(), "youtube-study-test-"));
  try {
    for (const file of ["host.mjs", "audio.mjs"]) {
      await copyFile(new URL(`native/${file}`, extension), join(root, file));
    }
    const fake = join(root, "codex.js");
    await writeFile(join(root, "settings.json"), JSON.stringify({ codex: fake, extensionId }));
    await writeFile(fake, `const args=process.argv.slice(2); let text=''; process.stdin.setEncoding('utf8');
      process.stdin.on('data',x=>text+=x); process.stdin.on('end',()=>{
      console.log(JSON.stringify({type:'thread.started',thread_id:'${uuid}'}));
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text: JSON.stringify({args,text})}})); });`);
    async function run(text, thread, origin = extensionId) {
      const host = spawn(process.execPath, [join(root, "host.mjs"), `chrome-extension://${origin}/`]);
      const chunks = [];
      host.stdout.on("data", (chunk) => chunks.push(chunk));
      host.stdin.on("error", () => {});
      const bytes = Buffer.from(JSON.stringify({ text, thread }));
      const header = Buffer.alloc(4);
      header.writeUInt32LE(bytes.length);
      host.stdin.end(Buffer.concat([header, bytes]));
      const code = await new Promise((resolve) => host.on("close", resolve));
      const response = Buffer.concat(chunks);
      if (code !== 0) return null;
      assert.equal(response.readUInt32LE(), response.length - 4);
      return JSON.parse(response.subarray(4));
    }
    const first = await run("整理第一部影片");
    const second = await run("整理下一部影片", first.thread);
    const followUp = await run("請比較兩部影片", second.thread);
    assert.equal(first.thread, uuid);
    assert.deepEqual(JSON.parse(second.result).args.slice(-4), ["resume", "--all", uuid, "-"]);
    assert.ok(JSON.parse(followUp.result).text.endsWith("請比較兩部影片"));
    assert.equal(await run("測試不允許來源", undefined, "b".repeat(32)), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("background reuses the library tab and the model thread while routing replies into video records", async (t) => {
  let active = false;
  let created = 0;
  let tabUrl;
  const navigations = [];
  let listener;
  let saved;
  const threads = [];
  const pendingStates = [];
  const chrome = {
    runtime: {
      getURL: () => "chrome-extension://example/chat.html",
      getContexts: async () => active ? [{ tabId: 1, windowId: 2, documentUrl: tabUrl + "#discussion" }] : [],
      onMessage: { addListener: (cb) => { listener = cb; } },
      onConnect: { addListener() {} },
      id: "extension",
      connectNative: () => {
        let onMessage;
        return {
          onMessage: { addListener: (cb) => { onMessage = cb; } }, onDisconnect: { addListener() {} }, disconnect() {},
          postMessage: ({ thread, text }) => {
            threads.push(thread);
            let result = "摘要 " + text;
            if (text.includes("恰好 5 題")) {
              assert.match(text, /片一/);
              assert.doesNotMatch(text, /片二/);
              result = JSON.stringify({ questions: Array.from({ length: 5 }, (_, index) => ({
                question: "第一部第 " + index + " 題",
                options: ["甲", "乙", "丙", "丁"],
                correctIndex: index % 4,
                explanation: "影片解釋的原因"
              })) });
            }
            queueMicrotask(() => onMessage({ thread: thread ?? (text.includes("恰好 5 題") ? "quiz-thread" : uuid), result }));
          }
        };
      }
    },
    tabs: {
      onRemoved: { addListener() {} },
      create: async ({ url }) => { tabUrl = url; active = true; created++; },
      update: async (tabId, { url }) => { if (url) { tabUrl = url; navigations.push({ tabId, url }); } }
    },
    windows: { update: async () => {} },
    storage: { local: { get: async () => ({ library: structuredClone(saved) }), set: async ({ library }) => { saved = structuredClone(library); if (saved.pending) pendingStates.push(saved.pending); } } }
  };
  globalThis.chrome = chrome;
  t.after(() => delete globalThis.chrome);
  await import(new URL("background.mjs", extension));
  const send = (message) => new Promise((resolve) => {
    if (!listener(message, { id: "extension" }, resolve)) resolve(undefined);
  });
  assert.deepEqual(await send({ type: "summarize", text: "影片一", video: { id: "Abcdef12345", title: "片一" } }), { ok: true });
  assert.deepEqual(await send({ type: "summarize", text: "影片二", video: { id: "Bbcdef12345", title: "片二" } }), { ok: true });
  assert.deepEqual(await send({ type: "ask", key: "Abcdef12345", text: "比較兩部", quote: "第一部的兩句摘要" }), { ok: true });
  assert.equal(created, 1);
  assert.deepEqual(threads, [null, uuid, uuid]);
  assert.equal(saved.videos.length, 2);
  assert.match(saved.videos[0].questions[0].answer, /比較兩部$/);
  assert.equal(saved.videos[0].questions[0].question, "比較兩部");
  assert.equal(saved.videos[0].questions[0].quote, "第一部的兩句摘要");
  assert.match(saved.videos[0].questions[0].answer, /第一部的兩句摘要/);
  assert.equal(saved.videos[1].questions.length, 0);
  assert.equal(saved.pending, null);
  assert.deepEqual(pendingStates.map(({ key }) => key), ["Abcdef12345", "Bbcdef12345", "Abcdef12345"]);
  assert.ok(pendingStates.every(({ startedAt }) => Number.isFinite(Date.parse(startedAt))));
  assert.equal(pendingStates[0].startedAt, saved.videos[0].requestedAt);

  assert.deepEqual(await send({ type: "generate-quiz", key: "Abcdef12345", count: 5 }), { ok: true });
  const quiz = saved.videos[0].quizzes[0];
  assert.equal(quiz.questions.length, 5);
  assert.equal(saved.videos[1].quizzes, undefined);
  assert.equal(saved.thread, uuid);
  assert.equal(threads.at(-1), null);
  assert.deepEqual(await send({ type: "grade-quiz", key: "Abcdef12345", quizId: quiz.id, answers: [1, 1, 2, 3, 0] }), { ok: true });
  assert.deepEqual(saved.videos[0].quizzes[0].result, { correct: 4, wrong: [{ index: 0, chosenIndex: 1 }] });
  const previous = structuredClone(saved.videos[0]);
  assert.deepEqual(await send({ type: "video-date", id: "Abcdef12345", publishedAt: "2026-12-15" }), { ok: true });
  assert.deepEqual(saved.videos[0], { ...previous, publishedAt: "2026-12-15" });
  await send({ type: "video-date", id: "Abcdef12345", publishedAt: "2026-11-02" });
  assert.equal(saved.videos[0].publishedAt, "2026-12-15");
  assert.equal(saved.videos[1].publishedAt, null);
  assert.equal(threads.length, 4);
  assert.deepEqual(await send({ type: "open" }), { ok: true });
  assert.equal(created, 1);
  assert.deepEqual(navigations, [{ tabId: 1, url: "chrome-extension://example/chat.html?view=library" }]);

  const remaining = structuredClone(saved.videos[1]);
  assert.deepEqual(await send({ type: "delete-note", key: "Abcdef12345" }), { ok: true });
  assert.deepEqual(saved.videos, [remaining]);
  assert.equal(threads.length, 4);
  assert.deepEqual(await send({ type: "delete-note", key: "Bbcdef12345" }), { ok: true });
  assert.deepEqual(saved.videos, []);
  assert.equal(saved.activeKey, undefined);
  assert.deepEqual((await send({ type: "library" })).library.videos, []);
  assert.deepEqual(await send({ type: "delete-note", key: "Bbcdef12345" }), { ok: true });
});
