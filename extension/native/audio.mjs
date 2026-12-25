import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const local = dirname(fileURLToPath(import.meta.url));
const python = join(local, "whisper-env", "Scripts", "python.exe");
const model = join(local, "whisper-base");
const script = join(local, "transcribe.py");
const maxAudioBytes = 50 * 1024 * 1024;

export function createAudioSession(send, reply) {
  let folder;
  let audio;
  let received = 0;
  let worker;
  let timer;
  let closed = false;
  let cancelled = false;

  function clean() {
    clearTimeout(timer);
    if (folder) {
      rmSync(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
      folder = undefined;
    }
  }

  function finish(result) {
    if (closed) return;
    closed = true;
    try { clean(); } catch { result = { error: "無法清除本機暫存音訊。" }; }
    reply(result);
  }

  function transcribe() {
    if (!received) return finish({ error: "沒有擷取到音訊。" });
    const env = { ...process.env, HF_HUB_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1" };
    worker = spawn(python, ["-I", script, model, audio], {
      env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"]
    });
    let output = "";
    let failure;
    const interrupt = (message) => {
      failure = message;
      worker.kill();
    };
    timer = setTimeout(() => interrupt("本機轉錄超時。請縮短播放片段後再試。"), 30 * 60 * 1000);
    worker.stdout.setEncoding("utf8");
    worker.stdout.on("data", (chunk) => {
      if (failure) return;
      output += chunk;
      if (Buffer.byteLength(output) > 700000) interrupt("逐字稿過長。請分成較短的片段轉錄。");
    });
    worker.on("error", () => { failure = "無法啟動本機 Whisper。請重新執行 Setup-Transcription.cmd。"; });
    worker.on("close", (code) => {
      if (cancelled) return finish({ cancelled: true });
      if (failure) return finish({ error: failure });
      if (code !== 0) return finish({ error: "本機 Whisper 轉錄失敗。請檢查安裝，或縮短片段後重試。" });
      try { finish({ segments: JSON.parse(output) }); }
      catch { finish({ error: "無法讀取本機逐字稿。" }); }
    });
  }

  return {
    accept(message) {
      if (closed) return;
      if (message.type === "audio-cancel") {
        if (!worker) return finish({ cancelled: true });
        cancelled = true;
        worker.kill();
        return;
      }
      if (!folder && message.type === "audio-start") {
        if (!existsSync(python) || !existsSync(script) ||
          !["model.bin", "config.json", "tokenizer.json"].every((file) => existsSync(join(model, file)))) {
          return finish({ error: "請先執行 Setup-Transcription.cmd 安裝本機 Whisper。" });
        }
        folder = mkdtempSync(join(tmpdir(), "yt-study-audio-"));
        audio = join(folder, "tab.webm");
        send({ ready: true });
        return;
      }
      if (!folder || worker) throw Error("Invalid audio session state");
      if (message.type === "audio-finish") return transcribe();
      if (message.type !== "audio-chunk" || typeof message.data !== "string" ||
        message.data.length > 350000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(message.data)) {
        throw Error("Invalid audio chunk");
      }
      const bytes = Buffer.from(message.data, "base64");
      received += bytes.length;
      if (received > maxAudioBytes) return finish({ error: "音訊超過單次轉錄的大小限制。請縮短片段後重試。" });
      appendFileSync(audio, bytes);
    },
    disconnect() {
      if (closed) return;
      closed = true;
      if (worker) {
        worker.once("close", () => { try { clean(); } catch {} });
        worker.kill();
      } else {
        try { clean(); } catch {}
      }
    }
  };
}
