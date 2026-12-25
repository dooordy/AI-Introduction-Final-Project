import { getWatchVideoId } from "./summary.mjs";

const offscreenUrl = chrome.runtime.getURL("transcription-offscreen.html");
const popupUrl = chrome.runtime.getURL("popup.html");
const progressUrl = chrome.runtime.getURL("transcription.html");
const storedTab = "transcriptionProgress";
let starting = false;
let closing = Promise.resolve();

chrome.runtime.onConnect.addListener((recorder) => {
  if (recorder.name !== "local-transcription" || recorder.sender?.id !== chrome.runtime.id ||
    recorder.sender.url !== offscreenUrl) return;
  const native = chrome.runtime.connectNative("com.youtube_study.summary");
  recorder.onMessage.addListener((message) => native.postMessage(message));
  native.onMessage.addListener((answer) => recorder.postMessage(answer));
  recorder.onDisconnect.addListener(() => native.disconnect());
  native.onDisconnect.addListener(() => {
    const reason = chrome.runtime.lastError?.message ?? "";
    const error = /not found|forbidden|specified|access/i.test(reason)
      ? "請先重新執行 Setup-Brave.cmd 和 Setup-Transcription.cmd。"
      : "本機轉錄程式已中斷。請重新執行 Setup-Brave.cmd 後再試。";
    try { recorder.postMessage({ error }); } catch {}
  });
});

function playbackState(id) {
  const url = new URL(location.href);
  const currentId = url.searchParams.get("v") ?? url.pathname.split("/").at(-1);
  const video = document.querySelector("#movie_player video.html5-main-video");
  if (currentId !== id || !video || document.querySelector("#movie_player.ad-showing")) return null;
  return { time: video.currentTime, duration: video.duration, paused: video.paused,
    ended: video.ended, seeking: video.seeking, rate: video.playbackRate };
}

async function readPlayback(tabId, id) {
  const [entry] = await chrome.scripting.executeScript({ target: { tabId }, func: playbackState, args: [id] });
  return entry?.result;
}

function tellRecorder(message) {
  return chrome.runtime.sendMessage({ ...message, target: "transcription-recorder" });
}

async function hasRecorder() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [offscreenUrl] });
  return contexts.length > 0;
}

async function start({ tabId, video }) {
  if (starting) throw Error("正在啟動轉錄，請稍候。");
  starting = true;
  let created = false;
  try {
    await closing;
    if (await hasRecorder()) {
      const { [storedTab]: previous } = await chrome.storage.session.get(storedTab);
      const progress = previous && await chrome.tabs.get(previous.tabId).catch(() => null);
      const state = await tellRecorder({ type: "status", id: previous?.id }).catch(() => null);
      if (progress && (progress.url ?? progress.pendingUrl)?.startsWith(progressUrl + "?") &&
        ["recording", "transcribing", "done"].includes(state?.value?.phase)) {
        await chrome.tabs.update(progress.id, { active: true });
        await chrome.windows.update(progress.windowId, { focused: true });
        return;
      }
      await chrome.offscreen.closeDocument();
    }
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (active?.id !== tabId || !video?.id || getWatchVideoId(active.url) !== video.id) {
      throw Error("影片已切換。請回到要轉錄的影片後重試。");
    }
    const state = await readPlayback(tabId, video.id);
    if (!Number.isFinite(state?.duration) || state.paused || state.ended || state.seeking || state.rate !== 1) {
      throw Error("請等廣告播完，並以 1 倍速播放影片後重試。直播暫不支援。");
    }
    await chrome.offscreen.createDocument({ url: "transcription-offscreen.html", reasons: ["USER_MEDIA"],
      justification: "Record audio from the YouTube tab you select for on-device transcription." });
    created = true;
    const id = crypto.randomUUID();
    const prepare = await tellRecorder({ type: "prepare", id, tabId, video });
    if (prepare?.error) throw Error(prepare.error);
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    const result = await tellRecorder({ type: "record", id, streamId });
    if (result?.error) throw Error(result.error);
    const progress = await chrome.tabs.create({ url: `${progressUrl}?job=${id}`, windowId: active.windowId });
    await chrome.storage.session.set({ [storedTab]: { id, tabId: progress.id } });
  } catch (error) {
    if (created) {
      await tellRecorder({ type: "cancel" }).catch(() => {});
      await chrome.offscreen.closeDocument().catch(() => {});
    }
    throw error;
  } finally {
    starting = false;
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== "transcription-background") return false;
  const work = sender.url === popupUrl && message.type === "start" ? start(message)
    : sender.url === offscreenUrl && message.type === "playback" ? readPlayback(message.tabId, message.videoId)
    : null;
  if (!work) return false;
  work.then((value) => respond({ ok: true, value }), (error) => respond({ error: error.message }));
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  closing = closing.then(async () => {
    const { [storedTab]: progress } = await chrome.storage.session.get(storedTab);
    if (progress?.tabId !== tabId) return;
    await chrome.storage.session.remove(storedTab);
    if (await hasRecorder()) {
      const result = await tellRecorder({ type: "cancel", id: progress.id }).catch(() => null);
      if (result?.ok) await chrome.offscreen.closeDocument();
    }
  }).catch(() => {});
});
