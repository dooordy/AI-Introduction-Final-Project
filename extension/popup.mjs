import { buildSummaryRequest, formatTime, getWatchVideoId, readManualTranscript, transcriptCoverage } from "./summary.mjs";
import { readYouTubeTranscript } from "./transcript.mjs";
import { readPlayerCaptions, readVisibleCaptions } from "./captions.mjs";
import { readPublishedDate } from "./published-date.mjs";

const byId = (id) => document.getElementById(id);
const videoTitle = byId("video-title");
const captionStatus = byId("caption-status");
const summarize = byId("summarize");
const recovery = byId("recovery");
const capture = byId("capture");
const manual = byId("manual");
const manualText = byId("manual-text");

let transcript;
let video;
let readAttempt = 0;

function setStatus(message, issue = false) {
  captionStatus.textContent = message;
  captionStatus.classList.toggle("error", issue);
}

function feedback(message = "") {
  const output = byId("action-status");
  output.hidden = !message;
  output.textContent = message;
}

function useTranscript(value) {
  transcript = value;
  videoTitle.textContent = value.title;
  const { first, last, notes } = transcriptCoverage(value);
  const timing = first === null ? "" : "（" + formatTime(first) + "–" + formatTime(last) + "）";
  const source = { manual: "已使用手動逐字稿", youtube: "已讀取轉錄稿", cc: "已讀取 CC 字幕" }[value.source];
  setStatus(source + timing + "。" + (notes.length ? " " + notes.join("。 ") + "。" : ""), notes.length > 0);
  summarize.disabled = false;
  recovery.hidden = true;
  feedback();
}

function showRecovery(message, videoChanged = false) {
  setStatus(message, true);
  recovery.hidden = false;
  capture.hidden = videoChanged;
  manual.hidden = videoChanged;
}

async function openLibrary() {
  try {
    const response = await chrome.runtime.sendMessage({ type: "open" });
    if (!response?.ok) throw Error(response?.error ?? "無法開啟影片庫。");
    window.close();
  } catch (error) {
    feedback(error.message);
  }
}

function savePublishedDate(id, publishedAt) {
  if (publishedAt) chrome.runtime.sendMessage({ type: "video-date", id, publishedAt }).catch(() => {});
}

async function readActiveVideo({ playback = false } = {}) {
  const attempt = ++readAttempt;
  transcript = null;
  summarize.disabled = true;
  recovery.hidden = true;
  feedback();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (attempt !== readAttempt) return;
    const id = getWatchVideoId(tab?.url);
    if (!id || tab?.id === undefined) {
      video = null;
      videoTitle.textContent = "影片庫";
      setStatus("正在開啟影片庫…");
      await openLibrary();
      return;
    }

    const title = tab.title?.replace(/\s*-\s*YouTube\s*$/i, "").trim() || "YouTube 影片";
    if (video?.id !== id) manualText.value = "";
    video = { id, title, duration: null };
    videoTitle.textContent = title;
    byId("summarize").hidden = false;
    setStatus(playback ? "正在擷取播放中的 CC（15 秒）。請保持播放和此視窗開啟。" : "正在讀取轉錄稿…");

    const target = { tabId: tab.id };
    const [dateRead] = await chrome.scripting.executeScript({
      target, world: "MAIN", func: readPublishedDate, args: [id]
    }).catch(() => []);
    if (attempt !== readAttempt) return;
    const publishedAt = dateRead?.result ?? null;
    video.publishedAt = publishedAt;
    savePublishedDate(id, publishedAt);

    const [injection] = await chrome.scripting.executeScript({
      target, func: playback ? readVisibleCaptions : readYouTubeTranscript, args: [id]
    });
    if (attempt !== readAttempt) return;
    let result = injection?.result;
    video = { ...video, duration: result?.duration, publishedAt: publishedAt ?? result?.publishedAt };
    if (!playback && !["ok", "video-changed"].includes(result?.status)) {
      setStatus("未讀到轉錄稿，正在讀取 CC 字幕…");
      const [cc] = await chrome.scripting.executeScript({
        target, world: "MAIN", func: readPlayerCaptions, args: [id]
      });
      if (attempt !== readAttempt) return;
      result = cc?.result;
    }
    video = { ...video, title: result?.title || title, duration: result?.duration ?? video.duration,
      publishedAt: publishedAt ?? result?.publishedAt ?? video.publishedAt };
    if (!publishedAt && result?.status !== "video-changed") savePublishedDate(id, video.publishedAt);
    if (result?.status === "ok") return useTranscript({ ...result, ...video });
    if (result?.status === "video-changed") return showRecovery("影片已切換，請重讀字幕。", true);
    showRecovery("讀不到轉錄稿或 CC。可重讀字幕、擷取播放中的 CC，或貼上逐字稿。");
  } catch {
    if (attempt === readAttempt) showRecovery("字幕讀取失敗，請重試。", !video?.id);
  }
}

async function summarizeVideo() {
  if (!transcript) return;
  summarize.disabled = true;
  feedback();
  const { id, title, publishedAt, source } = transcript;
  try {
    const response = await chrome.runtime.sendMessage({
      type: "summarize", video: { id, title, publishedAt, source }, text: buildSummaryRequest(transcript, "auto")
    });
    if (!response?.ok) feedback(response?.error ?? "未能啟動摘要，請重試。");
  } catch {
    feedback("未能啟動摘要，請重試。");
  } finally {
    summarize.disabled = !transcript;
  }
}

byId("retry").addEventListener("click", () => readActiveVideo());
capture.addEventListener("click", () => readActiveVideo({ playback: true }));
summarize.addEventListener("click", summarizeVideo);
byId("conversation").addEventListener("click", openLibrary);
byId("apply-manual").addEventListener("click", () => {
  if (!video?.id) return;
  const segments = readManualTranscript(manualText.value);
  if (!segments.length) {
    feedback("請先貼上逐字稿。");
    manualText.focus();
    return;
  }
  readAttempt++;
  manual.open = false;
  useTranscript({ ...video, source: "manual", segments });
});

await readActiveVideo();
