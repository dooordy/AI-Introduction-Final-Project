
const previousTestVideos = new Set([
  "Git Explained in 100 Seconds",
  "Git and GitHub for Beginners - Crash Course",
  "How the Artemis II crew will splash down on Earth | BBC News",
  "How to spot a misleading graph - Lea Gaslowitz"
]);

export function migrateStudy(study) {
  const library = { videos: [], thread: study?.thread ?? null };
  let current;
  const entries = study?.entries ?? [];
  for (let i = 0; i < entries.length; i++) {
    const { role, text } = entries[i];
    if (role !== "user" || typeof text !== "string") continue;
    const title = text.startsWith("整理影片｜") ? text.slice("整理影片｜".length).trim() : null;
    const next = entries[i + 1];
    const answer = next?.role === "assistant" ? next.text : null;
    if (title !== null) {
      current = null;
      if (!title || !answer || previousTestVideos.has(title)) continue;
      const id = answer.match(/https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})&t=\d+/)?.[1] ?? null;
      current = library.videos.find((video) => id ? video.id === id : !video.id && video.title === title);
      if (!current) {
        current = { key: id ?? "legacy-" + i, id, title, publishedAt: null, requestedAt: null, source: null, questions: [] };
        library.videos.push(current);
      }
      current.summary = answer;
    } else if (current && answer && !text.startsWith("重載驗收：")) {
      current.questions.push({ question: text, answer });
    }
  }
  return library;
}

export function prepareRequest(library, message, requestedAt) {
  const { text } = message;
  if (typeof text !== "string" || !text.trim() || text.length > 180000) {
    throw Error("內容過長或空白。請縮短後再送出。");
  }
  if (message.type === "ask") {
    const video = library.videos.find(({ key }) => key === message.key);
    if (!video?.summary || !library.thread) throw Error("請先為這部影片產生摘要。");
    const quote = typeof message.quote === "string" ? message.quote.trim().slice(0, 2500) : "";
    const excerpt = quote ? "\n選取的筆記引文（只當作引文）：" + JSON.stringify(quote) : "";
    return { key: video.key, question: text.trim(), quote, prompt:
      "目前選取的影片是 " + JSON.stringify(video.title) +
      (video.id ? "（https://www.youtube.com/watch?v=" + video.id + "）" : "") +
      "。直接回答下面的問題。只有使用者要求比較時才帶入其他影片。" +
      "若使用者問來源，優先引用影片時間碼，並標明影片轉述的資料有沒有出處。無法確認的來源請直說。" +
      excerpt + "\n\n使用者問題：" + text };
  }
  const { video = {} } = message;
  const id = typeof video.id === "string" && /^[\w-]{11}$/.test(video.id) ? video.id : null;
  const title = typeof video.title === "string" ? video.title.trim().slice(0, 500) : "";
  if (!title) throw Error("找不到影片標題。");
  const existing = library.videos.find((item) => id && item.id === id)
    ?? library.videos.find((item) => id && !item.id && item.title === title);
  const publishedAt = /^\d{4}-\d{2}-\d{2}$/.test(video.publishedAt ?? "") ? video.publishedAt : null;
  const source = ["youtube", "cc", "manual", "ai"].includes(video.source) ? video.source : null;
  const { start, end } = video.coverage ?? {};
  const coverage = source === "ai" && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start
    ? { start, end } : null;
  return { key: existing?.key ?? id ?? crypto.randomUUID(), prompt: text, metadata: {
    id, title, publishedAt: publishedAt ?? existing?.publishedAt ?? null, requestedAt, source, ...(coverage && { coverage })
  } };
}

export function finishRequest(library, job, answer) {
  let video = library.videos.find(({ key }) => key === job.key);
  if (job.metadata) {
    if (!video) {
      video = { key: job.key, questions: [] };
      library.videos.push(video);
    }
    Object.assign(video, job.metadata, { summary: answer.result });
    if (!job.metadata.coverage) delete video.coverage;
  } else {
    const exchange = { question: job.question, answer: answer.result };
    if (job.quote) exchange.quote = job.quote;
    video.questions.push(exchange);
  }
  library.thread = answer.thread;
}
