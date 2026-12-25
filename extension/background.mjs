
import { finishRequest, migrateStudy, prepareRequest } from "./library.mjs";
import { gradeQuiz, prepareQuiz, saveQuiz } from "./quiz.mjs";

const chatUrl = chrome.runtime.getURL("chat.html");
const libraryUrl = chatUrl + "?view=library";
let opening;
let running = false;

async function openChat(showLibrary = false) {
  while (opening) await opening.catch(() => {});
  opening = (async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["TAB"] });
    const context = contexts.find(({ documentUrl }) => documentUrl?.split(/[?#]/)[0] === chatUrl);
    if (!context) {
      await chrome.tabs.create({ url: showLibrary ? libraryUrl : chatUrl });
      return;
    }
    const currentUrl = context.documentUrl.split("#")[0];
    if (showLibrary && currentUrl !== libraryUrl) {
      await chrome.tabs.update(context.tabId, { active: true, url: libraryUrl });
    } else {
      if (showLibrary) await chrome.tabs.reload(context.tabId);
      await chrome.tabs.update(context.tabId, { active: true });
    }
    await chrome.windows.update(context.windowId, { focused: true });
  })();
  try { await opening; } finally { opening = null; }
}

async function getLibrary() {
  const { library, study } = await chrome.storage.local.get(["library", "study"]);
  return library ?? migrateStudy(study);
}

const save = (library) => chrome.storage.local.set({ library });

function callCodex(text, thread) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative("com.youtube_study.summary");
    port.onMessage.addListener((answer) => {
      resolve(answer);
      port.disconnect();
    });
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? "";
      const help = /not found|forbidden|specified|access/i.test(reason)
        ? "尚未連接本機摘要程式。請先執行擴充功能資料夾內的 Setup-Brave.cmd。"
        : "本機摘要程式已中斷。請確認 Codex CLI 可用，然後重試。";
      reject(new Error(help));
    });
    port.postMessage({ text, thread });
  });
}

async function submit(message) {
  if (running) throw Error("正在整理上一則，請等它完成。");
  running = true;
  try {
    const requestedAt = new Date().toISOString();
    const library = await getLibrary();
    if (message.type === "delete-note") {
      const index = library.videos.findIndex(({ key }) => key === message.key);
      if (index === -1) return;
      library.videos.splice(index, 1);
      if (library.activeKey === message.key) delete library.activeKey;
      if (library.pending?.key === message.key) library.pending = null;
      await save(library);
      return;
    }
    if (message.type === "video-date") {
      const { id, publishedAt } = message;
      if (typeof id !== "string" || !/^[\w-]{11}$/.test(id) ||
        typeof publishedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(publishedAt)) return;
      const date = new Date(publishedAt);
      if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== publishedAt) return;
      const note = library.videos.find((item) => item.id === id);
      if (!library.pending && note && !note.publishedAt) {
        note.publishedAt = publishedAt;
        await save(library);
      }
      return;
    }
    const isQuiz = message.type === "generate-quiz";
    const video = library.videos.find(({ key }) => key === message.key);
    if (message.type === "grade-quiz") {
      gradeQuiz(video, message.quizId, message.answers);
      delete library.error;
      library.pending = null;
      await save(library);
      return;
    }
    const job = isQuiz ? { key: message.key, prompt: prepareQuiz(video, message.count) }
      : prepareRequest(library, message, requestedAt);
    library.pending = { key: job.key, kind: message.type, title: job.metadata?.title ?? null, startedAt: requestedAt };
    library.error = "";
    if (job.metadata) library.activeKey = job.key;
    await save(library);
    if (job.metadata) openChat().catch(() => {});
    try {
      const answer = await callCodex(job.prompt, isQuiz ? null : library.thread);
      if (answer.error) throw Error(answer.error);
      if (!answer.thread || typeof answer.result !== "string" || !answer.result.trim()) {
        throw Error("摘要程式回傳的格式無法辨識。");
      }
      if (isQuiz) saveQuiz(video, message.count, answer.result, requestedAt);
      else finishRequest(library, job, answer);
    } catch (error) {
      library.error = error.message;
      throw error;
    } finally {
      library.pending = null;
      await save(library);
    }
  } finally {
    running = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  switch (message.type) {
    case "open":
      openChat(true).then(() => respond({ ok: true }), () => respond({ error: "無法開啟影片庫。" }));
      return true;
    case "library":
      getLibrary().then((library) => respond({ library, running }), (error) => respond({ error: error.message }));
      return true;
    case "summarize":
    case "ask":
    case "generate-quiz":
    case "grade-quiz":
    case "video-date":
    case "delete-note":
      submit(message).then(() => respond({ ok: true }), (error) => respond({ error: error.message }));
      return true;
    default:
      return false;
  }
});
