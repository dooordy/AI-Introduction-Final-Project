
import { renderMarkdown } from "./markdown.mjs";
import { noteOutline } from "./outline.mjs";
import { createQuizView } from "./quiz-page.mjs";
import { formatTime } from "./summary.mjs";

const quizView = createQuizView();
const showLibraryOnLoad = new URLSearchParams(location.search).get("view") === "library";

const byId = (id) => document.getElementById(id);
const question = byId("question");
const filter = byId("filter");
const status = byId("status");
const processing = byId("processing");
const processingTitle = byId("processing-title");
const elapsed = byId("elapsed");
const quoteAction = byId("quote-selection");
const useSelection = byId("use-selection");
const datesFormatter = new Intl.DateTimeFormat("zh-TW", { dateStyle: "medium" });
const sourceNames = { youtube: "YouTube 轉錄稿", cc: "YouTube CC 字幕", manual: "手動逐字稿", ai: "AI 語音轉錄" };
let state = { videos: [] };
let selectedKey = null;
let interrupted = false;
let submitting = false;
let elapsedTimer;
let notice = "";
let quote = "";
let selectedText = "";
let deleteKey;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function dateLabel(video, name) {
  if (name === "影片日期") return video.publishedAt?.replaceAll("-", "/") ?? "未記錄";
  const date = new Date(video.requestedAt ?? NaN);
  return Number.isFinite(date.getTime()) ? datesFormatter.format(date) : "未記錄";
}

function metadata(video, detail = false) {
  const container = element(detail ? "dl" : "span");
  container.className = "metadata";
  for (const label of ["影片日期", "摘要日期"]) {
    const row = element(detail ? "div" : "span");
    row.append(element(detail ? "dt" : "strong", label), element(detail ? "dd" : "span", dateLabel(video, label)));
    container.append(row);
  }
  if (detail && sourceNames[video.source]) {
    const row = element("div");
    row.append(element("dt", "來源"), element("dd", sourceNames[video.source]));
    container.append(row);
    if (video.source === "ai" && video.coverage) {
      const { start, end } = video.coverage;
      const coverage = element("div");
      coverage.append(element("dt", "擷取範圍"), element("dd", `約 ${formatTime(start)}–${formatTime(end)}`));
      container.append(coverage);
    }
  }
  return container;
}

function setQuote(value) {
  quote = value;
  byId("quote-preview").hidden = !quote;
  byId("quote-text").textContent = quote;
}

function clearSelection() {
  selectedText = "";
  quoteAction.hidden = true;
  useSelection.disabled = true;
}

function updateSelection() {
  clearSelection();
  const selection = window.getSelection();
  if (byId("composer").hidden || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const inside = ["summary", "questions"].some((id) => byId(id).contains(range.commonAncestorContainer));
  if (!inside) return;

  selectedText = selection.toString().trim().slice(0, 2500);
  if (!selectedText) return;
  useSelection.disabled = false;
  const rect = range.getBoundingClientRect();
  if (!rect.width || rect.bottom < 0 || rect.top > window.innerHeight) return;

  quoteAction.hidden = false;
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - quoteAction.offsetWidth - 8));
  const top = rect.top >= 58 ? rect.top - quoteAction.offsetHeight - 9 : rect.bottom + 9;
  quoteAction.style.left = left + "px";
  quoteAction.style.top = Math.max(8, Math.min(top, window.innerHeight - quoteAction.offsetHeight - 8)) + "px";
}

function quoteSelection() {
  if (!selectedText) return;
  setQuote(selectedText);
  window.getSelection()?.removeAllRanges();
  clearSelection();
  question.focus({ preventScroll: true });
}

function renderProcessing(pending, inDetail) {
  const location = byId(inDetail && pending?.key === selectedKey ? "note-progress" : "library-progress");
  if (processing.parentElement !== location) location.append(processing);
  processing.hidden = !pending;
  clearInterval(elapsedTimer);
  if (!pending) return;
  const title = pending.title
    ? (inDetail && pending.key === selectedKey ? "正在產生摘要" : "正在產生摘要｜" + pending.title)
    : pending.kind === "generate-quiz" ? "正在產生影片小考" : "正在回答追問";
  if (processingTitle.textContent !== title) processingTitle.textContent = title;
  const started = Date.parse(pending.startedAt);
  elapsed.hidden = !Number.isFinite(started);
  if (elapsed.hidden) return;

  const updateElapsed = () => {
    const seconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
    elapsed.textContent = "已等待 " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  };
  updateElapsed();
  elapsedTimer = setInterval(updateElapsed, 1000);
}

function show(key) {
  selectedKey = key;
  question.value = "";
  notice = "";
  setQuote("");
  clearSelection();
  render();
  if (byId("detail").hidden) filter.focus();
  else byId("video-title").focus();
  window.scrollTo(0, 0);
}

function renderOutline(summary, hasDiscussion) {
  const headings = Array.from(summary.querySelectorAll(":scope > :is(h2, h3, h4, h5, h6)"));
  const opening = summary.querySelector(":scope > p:first-child")?.textContent ?? "";
  const entries = summary.hidden ? [] : noteOutline(headings, opening, hasDiscussion);
  byId("note-outline").hidden = !entries.length;
  byId("outline-items").replaceChildren(...entries.map(({ label, id, target }) => {
    if (target) target.id = id;
    const item = element("li");
    const link = element("a", label);
    link.href = "#" + id;
    link.addEventListener("click", (event) => {
      const section = byId(id);
      if (!section) return;
      event.preventDefault();
      section.tabIndex = -1;
      section.focus({ preventScroll: true });
      section.scrollIntoView({ block: "start" });
    });
    item.append(link);
    return item;
  }));
}

function render() {
  const video = state.videos.find(({ key }) => key === selectedKey);
  const pendingTitle = state.pending?.key === selectedKey && !interrupted ? state.pending.title : null;
  const inDetail = Boolean(video || pendingTitle);
  const pending = Boolean(state.pending && !interrupted);
  status.textContent = pending ? "" : state.error || (interrupted ? "上一次整理已中斷，可以重新送出。" : notice);
  renderProcessing(pending ? state.pending : null, inDetail);
  status.classList.toggle("error", Boolean(!pending && (state.error || interrupted)));
  status.hidden = !status.textContent;
  byId("library").hidden = inDetail;
  byId("detail").hidden = !inDetail;
  byId("composer").hidden = !video?.summary;
  byId("delete-note").hidden = !video?.summary;
  byId("delete-note").disabled = pending;
  quizView.update(video, pending ? state.pending : null, state.error, interrupted);

  if (!inDetail) {
    const query = filter.value.trim().toLocaleLowerCase();
    const videos = [...state.videos].reverse().sort((a, b) => (b.requestedAt ?? "").localeCompare(a.requestedAt ?? ""));
    const visible = videos.filter(({ title }) => title.toLocaleLowerCase().includes(query));
    const cards = visible.map((item) => {
      const card = element("li");
      const button = element("button");
      button.type = "button";
      button.className = "video-card";
      const title = element("strong", item.title);
      title.className = "title";
      button.append(title, metadata(item));
      button.addEventListener("click", () => show(item.key));
      card.append(button);
      return card;
    });
    byId("videos").replaceChildren(...cards);
    byId("empty").hidden = videos.length > 0 || pending;
    byId("no-match").hidden = !videos.length || visible.length > 0;
    return;
  }

  byId("video-title").textContent = video?.title ?? pendingTitle;
  const original = byId("original");
  const id = video?.id;
  original.hidden = !id || !/^[\w-]{11}$/.test(id);
  if (!original.hidden) original.href = "https://www.youtube.com/watch?v=" + id;
  const dates = byId("dates");
  dates.replaceChildren(...(video ? metadata(video, true).children : []));
  const summary = byId("summary");
  summary.hidden = !video?.summary;
  summary.replaceChildren(renderMarkdown(video?.summary, { skipTitle: true }));
  const hasDiscussion = Boolean(video?.questions?.length);
  byId("discussion").hidden = !hasDiscussion;
  renderOutline(summary, hasDiscussion);
  byId("latest-answer").hidden = !video?.questions?.length;
  byId("questions").replaceChildren(...(video?.questions ?? []).map(({ question: prompt, answer, quote: excerpt }) => {
    const exchange = element("article");
    exchange.className = "paper exchange";
    const body = element("div");
    body.className = "prose";
    body.append(renderMarkdown(answer));
    exchange.append(element("h3", prompt));
    if (excerpt) exchange.append(element("blockquote", excerpt));
    exchange.append(body);
    return exchange;
  }));
  const send = byId("send");
  send.disabled = pending || submitting || !state.thread;
  send.textContent = submitting || (pending && state.pending.kind === "ask" && state.pending.key === selectedKey)
    ? "等待回覆…" : pending ? "處理中…" : "送出";
}

const deleteDialog = byId("delete-dialog");
const confirmDelete = byId("confirm-delete");
const deleteError = byId("delete-error");

byId("delete-note").addEventListener("click", () => {
  const video = state.videos.find(({ key }) => key === selectedKey);
  if (!video) return;
  deleteKey = video.key;
  byId("delete-name").textContent = video.title;
  deleteError.hidden = true;
  deleteDialog.showModal();
});
byId("cancel-delete").addEventListener("click", () => deleteDialog.close());
confirmDelete.addEventListener("click", async () => {
  confirmDelete.disabled = true;
  deleteError.hidden = true;
  try {
    const response = await chrome.runtime.sendMessage({ type: "delete-note", key: deleteKey });
    if (!response?.ok) throw Error(response?.error ?? "無法刪除筆記，請重試。");
    deleteDialog.close();
    show(null);
    notice = "已刪除影片筆記。";
    render();
  } catch (error) {
    deleteError.textContent = error.message;
    deleteError.hidden = false;
  } finally {
    confirmDelete.disabled = false;
  }
});

byId("home").addEventListener("click", () => show(null));
byId("back").addEventListener("click", () => show(null));
filter.addEventListener("input", render);
document.addEventListener("selectionchange", updateSelection);
window.addEventListener("scroll", () => { quoteAction.hidden = true; }, { passive: true });
for (const button of [quoteAction, useSelection]) {
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("click", quoteSelection);
}
byId("remove-quote").addEventListener("click", () => setQuote(""));

byId("ask").addEventListener("submit", async (event) => {
  event.preventDefault();
  const text = question.value.trim();
  const key = selectedKey;
  if (!text || !key || submitting) return;
  const excerpt = quote;
  submitting = true;
  byId("send").disabled = true;
  byId("send").textContent = "等待回覆…";
  question.value = "";
  setQuote("");
  try {
    const response = await chrome.runtime.sendMessage({ type: "ask", key, text, quote: excerpt });
    if (!response?.ok) throw Error(response?.error ?? "無法送出問題。");
  } catch (error) {
    if (selectedKey === key && !question.value && !quote) {
      question.value = text;
      setQuote(excerpt);
    }
    state.error = error.message;
  } finally {
    submitting = false;
    render();
  }
});

let receivedUpdate = false;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.library?.newValue) return;
  receivedUpdate = true;
  state = changes.library.newValue;
  interrupted = false;
  const previous = changes.library.oldValue?.pending;
  if (!state.pending && previous && !state.error) {
    notice = previous.kind === "generate-quiz" ? "試題已產生" : previous.title ? "摘要已完成" : "已收到追問回覆";
  }
  if (state.pending?.title && state.activeKey === state.pending.key &&
    (!previous || previous.startedAt !== state.pending.startedAt)) {
    show(state.activeKey);
  } else {
    render();
  }
});

try {
  const response = await chrome.runtime.sendMessage({ type: "library" });
  if (!response?.library) throw Error(response?.error ?? "無法開啟影片庫。");
  if (!receivedUpdate) {
    state = response.library;
    interrupted = Boolean(state.pending && !response.running);
    selectedKey = showLibraryOnLoad ? null : state.activeKey ?? null;
    render();
  }
} catch (error) {
  state.error = error.message;
  render();
}
