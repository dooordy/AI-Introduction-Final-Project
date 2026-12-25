const maxSeconds = 2 * 60 * 60;
const progressUrl = chrome.runtime.getURL("transcription.html") + "?";
const backgroundUrl = chrome.runtime.getURL("background.mjs");
let job;

function snapshot() {
  const { id, tabId, video, phase, start, end, segments, error } = job;
  return { id, tabId, video, phase, start, end, segments, error };
}

function stopAudio(current) {
  clearTimeout(current.watch);
  current.stream?.getTracks().forEach((track) => track.stop());
  current.output?.close().catch(() => {});
}

function endJob(current, phase, error) {
  current.phase = phase;
  current.error = error;
  if (current.recorder?.state === "recording") current.recorder.stop();
  stopAudio(current);
}

function sendAudio(current, type, extra) {
  current.port.postMessage({ type, ...extra });
}

function readPlayback(current) {
  return chrome.runtime.sendMessage({ target: "transcription-background", type: "playback",
    tabId: current.tabId, videoId: current.video.id }).then((response) => response?.value);
}

function prepare(message) {
  if (job) throw Error("已有一項本機轉錄工作。");
  const current = job = { id: message.id, tabId: message.tabId, video: message.video, phase: "preparing" };
  const port = current.port = chrome.runtime.connect({ name: "local-transcription" });
  return new Promise((resolve, reject) => {
    const wait = setTimeout(() => {
      endJob(current, "error", "本機轉錄程式沒有回應。");
      port.disconnect();
      reject(Error(current.error));
    }, 8000);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      const reason = "本機轉錄連線已中斷，請再試一次。";
      clearTimeout(wait);
      current.closed = true;
      if (["done", "error", "cancelled"].includes(current.phase)) return;
      endJob(current, "error", reason);
      reject(Error(reason));
    });
    port.onMessage.addListener((answer) => {
      clearTimeout(wait);
      if (answer.ready) return resolve();
      current.closed = true;
      port.disconnect();
      if (["error", "cancelled"].includes(current.phase)) return;
      if (answer.error) {
        const error = current.phase === "preparing" && answer.error.startsWith("無法處理這個請求")
          ? "請重新執行新版的 Setup-Brave.cmd，再試一次。" : answer.error;
        endJob(current, "error", error);
        reject(Error(error));
        return;
      }
      const segments = Array.isArray(answer.segments) && answer.segments
        .filter(({ time, text }) => Number.isFinite(time) && time >= 0 && current.start + time <= current.end &&
          typeof text === "string" && text.trim())
        .map(({ time, text }) => ({ time: current.start + time, text }));
      if (!segments?.length) return endJob(current, "error", "這段音訊沒有辨識到可用的語音。請確認影片有對白。");
      current.segments = segments;
      endJob(current, "done");
    });
    sendAudio(current, "audio-start");
  });
}

async function cancel(current) {
  if (current.phase !== "error") endJob(current, "cancelled");
  delete current.segments;
  if (current.closed) return;
  const port = current.port;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      port.disconnect();
      resolve();
    }, 3000);
    const done = () => { clearTimeout(timer); resolve(); };
    port.onDisconnect.addListener(done);
    port.onMessage.addListener(done);
    try { sendAudio(current, "audio-cancel"); } catch { done(); }
  });
}

function failCapture(current, message) {
  endJob(current, "error", message);
  void cancel(current);
}

async function sendBlob(current, blob) {
  const sliceBytes = 192 * 1024;
  for (let offset = 0; offset < blob.size && !current.closed &&
    ["recording", "transcribing"].includes(current.phase); offset += sliceBytes) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + sliceBytes).arrayBuffer());
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    if (!current.closed && ["recording", "transcribing"].includes(current.phase)) {
      sendAudio(current, "audio-chunk", { data: btoa(binary) });
    }
  }
}

function finishRecording(current) {
  if (current.phase !== "recording") return;
  if (current.end - current.start < 2) return failCapture(current, "擷取片段太短。請讓影片播放幾秒後再停止。");
  endJob(current, "transcribing");
}

async function checkPlayback(current, requestedStop = false) {
  const state = await readPlayback(current).catch(() => null);
  if (current.phase !== "recording") return;
  const elapsed = (performance.now() - current.started) / 1000;
  if (!state || !Number.isFinite(state.time) || state.seeking || state.rate !== 1 ||
    Math.abs(state.time - current.start - elapsed) > 2.5 || state.time < current.end - 0.25) {
    return failCapture(current, "播放位置改變或播放中斷，無法保留可靠時間碼。請以 1 倍速連續播放後重試。");
  }
  current.end = Math.max(current.end, state.time);
  if (requestedStop || state.paused || state.ended || elapsed >= maxSeconds) return finishRecording(current);
  clearTimeout(current.watch);
  current.watch = setTimeout(() => void checkPlayback(current), 750);
}

async function record(current, streamId) {
  current.stream = await navigator.mediaDevices.getUserMedia({ audio: {
    mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId }
  }, video: false });
  if (current.phase !== "preparing") {
    stopAudio(current);
    throw Error(current.error ?? "本機轉錄已中斷。");
  }
  const output = current.output = new AudioContext();
  output.createMediaStreamSource(current.stream).connect(output.destination);
  void output.resume().catch(() => {});
  const recorder = current.recorder = new MediaRecorder(current.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 48000 });
  const playback = await readPlayback(current);
  if (current.phase !== "preparing" || !Number.isFinite(playback?.time) || !Number.isFinite(playback.duration) ||
    playback.paused || playback.ended || playback.seeking || playback.rate !== 1) {
    throw Error(current.error ?? "請先以 1 倍速播放要轉錄的影片片段。");
  }
  current.video.duration = playback.duration;
  current.start = current.end = playback.time;
  current.chunks = Promise.resolve();
  recorder.addEventListener("dataavailable", ({ data }) => {
    current.chunks = current.chunks.then(() => sendBlob(current, data)).catch(() => {
      if (!current.closed) failCapture(current, "音訊無法傳給本機轉錄程式。");
    });
  });
  recorder.addEventListener("error", () => failCapture(current, "Brave 音訊擷取失敗。"));
  current.stream.getAudioTracks()[0]?.addEventListener("ended", () => {
    if (current.phase === "recording") failCapture(current, "YouTube 分頁的音訊擷取已中斷。");
  });
  recorder.addEventListener("stop", async () => {
    await current.chunks;
    if (current.phase !== "transcribing" || current.closed) return;
    try { sendAudio(current, "audio-finish"); }
    catch { failCapture(current, "本機轉錄程式已中斷。"); }
  });
  current.phase = "recording";
  current.started = performance.now();
  recorder.start(1000);
  current.watch = setTimeout(() => void checkPlayback(current), 750);
}

async function handle(message, sender) {
  const worker = !sender.tab && (!sender.url || sender.url === backgroundUrl || sender.url === chrome.runtime.getURL(""));
  if (worker && message.type === "prepare") return prepare(message);
  if (!job || (message.id && message.id !== job.id)) throw Error("找不到這次轉錄工作。");
  if (worker && message.type === "record") return record(job, message.streamId);
  if (message.type === "cancel") return cancel(job);
  if (worker && message.type === "status") return snapshot();
  if (!sender.url?.startsWith(progressUrl)) throw Error("無法操作這次轉錄。");
  if (message.type === "stop") return checkPlayback(job, true);
  if (message.type === "status") return snapshot();
  throw Error("無法辨識這個轉錄操作。");
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== "transcription-recorder") return false;
  handle(message, sender).then((value) => respond({ ok: true, value }), (error) => respond({ error: error.message }));
  return true;
});
