import { buildSummaryRequest, formatTime } from "./summary.mjs";

const byId = (id) => document.getElementById(id);
const status = byId("status");
const issue = byId("error");
const range = byId("range");
const summarize = byId("summarize");
const cancel = byId("cancel");
const stop = byId("stop");
const back = byId("video");
const id = new URLSearchParams(location.search).get("job");
let current;
let polling;
let submitting = false;
let submitted = false;

const phases = {
  preparing: ["正在連接本機 Whisper", "請保持此頁開啟。"],
  recording: ["正在擷取影片音訊", "請讓原片以 1 倍速連續播放。可隨時停止擷取，也可等影片播完。"],
  transcribing: ["正在本機轉錄", "影片音訊由這台電腦轉成文字。片段越長，等待時間可能越久。"],
  done: ["逐字稿已就緒", "確認擷取範圍後，按「產生摘要」才會將逐字稿交給 Codex。"],
  cancelled: ["已取消轉錄", "可回到原片重新開始。"],
  error: ["轉錄中斷", "可回到原片重試。"]
};

function tell(type) {
  return chrome.runtime.sendMessage({ target: "transcription-recorder", type, id });
}

function showError(message) {
  issue.hidden = !message;
  issue.textContent = message;
}

function render(state) {
  const { phase, start, end, video, error } = state;
  const [title, detail] = phases[phase];
  const titleText = submitting ? "已送出摘要，請查看影片庫" : title;
  if (status.textContent !== titleText) status.textContent = titleText;
  byId("title").textContent = video.title;
  byId("detail").textContent = submitting ? "Codex 正在整理這段逐字稿。" : detail;
  byId("indicator").hidden = !["recording", "transcribing"].includes(phase) && !submitting;
  range.hidden = !Number.isFinite(start) || phase === "cancelled" || phase === "error";
  if (!range.hidden) range.textContent = `約 ${formatTime(start)}–${formatTime(end)}`;
  stop.hidden = phase !== "recording";
  cancel.hidden = !["recording", "transcribing", "done"].includes(phase) || submitting || submitted;
  cancel.textContent = phase === "done" ? "捨棄這份逐字稿" : "取消";
  back.hidden = false;
  summarize.hidden = phase !== "done" || submitted;
  summarize.disabled = submitting;
  if (phase === "error") showError(error);
}

async function refresh() {
  try {
    const response = await tell("status");
    if (!response?.ok) throw Error(response?.error ?? "找不到這次轉錄工作。");
    current = response.value;
    render(current);
    if (["recording", "transcribing", "preparing"].includes(current.phase)) polling = setTimeout(refresh, 800);
  } catch {
    status.textContent = "找不到這次轉錄工作";
    byId("indicator").hidden = true;
    stop.hidden = cancel.hidden = summarize.hidden = true;
    showError("請回到 YouTube 影片，從擴充功能重新開始轉錄。");
  }
}

async function control(button, operation) {
  button.disabled = true;
  showError("");
  try {
    await operation();
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
}

function changeCapture(button, type) {
  return control(button, async () => {
    const result = await tell(type);
    if (!result?.ok) throw Error(result?.error ?? "無法更新錄音狀態。");
    clearTimeout(polling);
    await refresh();
  });
}

back.addEventListener("click", () => control(back, async () => {
  const tab = await chrome.tabs.update(current.tabId, { active: true }).catch(() => null);
  if (!tab) throw Error("原影片分頁已關閉。");
  await chrome.windows.update(tab.windowId, { focused: true });
}));
stop.addEventListener("click", () => void changeCapture(stop, "stop"));
cancel.addEventListener("click", () => void changeCapture(cancel, "cancel"));
summarize.addEventListener("click", () => void control(summarize, async () => {
  if (current?.phase !== "done" || submitting || submitted) return;
  const { video, start, end, segments } = current;
  const metadata = { id: video.id, title: video.title, publishedAt: video.publishedAt, source: "ai", coverage: { start, end } };
  const text = buildSummaryRequest({ ...metadata, duration: video.duration, segments }, "auto");
  if (text.length > 180000) throw Error("逐字稿超過摘要可處理的上限。請使用較短的影片片段。");
  submitting = true;
  render(current);
  try {
    const response = await chrome.runtime.sendMessage({ type: "summarize", video: metadata, text });
    if (!response?.ok) throw Error(response?.error ?? "摘要失敗，可再次送出。");
    submitted = true;
    await tell("cancel").catch(() => {});
    status.textContent = "摘要已存入影片庫";
    byId("detail").textContent = "可在影片庫查看摘要。";
  } finally {
    submitting = false;
    if (!submitted) render(current);
    else {
      byId("indicator").hidden = true;
      summarize.hidden = true;
    }
  }
}));

await refresh();
