import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

try {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const hex = createHash("sha256").update(Buffer.from(manifest.key, "base64")).digest("hex").slice(0, 32);
  const extensionId = [...hex].map((char) => String.fromCharCode(97 + parseInt(char, 16))).join("");
  const app = "com.youtube_study.summary";
  const root = join(process.env.LOCALAPPDATA, "YouTube-Study-Brave");
  const launcher = join(root, "host.cmd");
  const config = join(root, `${app}.json`);
  const codexEntries = execFileSync("where.exe", ["codex"], { encoding: "utf8" }).trim().split(/\r?\n/);
  const candidates = codexEntries.flatMap((file) => [file.endsWith(".exe") ? file : "", join(dirname(file), "node_modules", "@openai", "codex", "bin", "codex.js")]);
  const codex = candidates.find((file) => file && existsSync(file));
  if (!codex) throw Error("Codex CLI not found. Install Codex CLI and sign in with ChatGPT first.");
  if (/[%\r\n"]/.test(process.execPath)) throw Error("Unsupported Node.js installation path.");

  mkdirSync(root, { recursive: true });
  for (const file of ["host.mjs", "audio.mjs", "transcribe.py"]) {
    copyFileSync(fileURLToPath(new URL(file, import.meta.url)), join(root, file));
  }
  writeFileSync(join(root, "settings.json"), JSON.stringify({ codex, extensionId }));
  writeFileSync(launcher, `@echo off\r\n"${process.execPath}" "%~dp0host.mjs" %*\r\n`);
  writeFileSync(config, JSON.stringify({
    name: app, description: "YouTube Study for Brave", path: launcher, type: "stdio",
    allowed_origins: [`chrome-extension://${extensionId}/`]
  }, null, 2));
  const browserPaths = ["Chromium", "Google\\Chrome"];
  for (const browserPath of browserPaths) {
    const key = `HKCU\\Software\\${browserPath}\\NativeMessagingHosts\\${app}`;
    execFileSync("reg.exe", ["add", key, "/ve", "/t", "REG_SZ", "/d", config, "/f"], { stdio: "inherit" });
    execFileSync("reg.exe", ["query", key, "/ve"], { stdio: "ignore" });
  }
  console.log("Setup complete. Load the extension folder in brave://extensions.");
} catch (error) {
  console.error(`Setup failed. ${error.message}`);
  process.exitCode = 1;
}
