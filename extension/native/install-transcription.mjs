import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

function run(program, args) {
  const result = spawnSync(program, args, { stdio: "inherit", windowsHide: true });
  if (result.status !== 0) throw Error(result.error?.message ?? `${program} exited with status ${result.status}`);
}

try {
  const root = join(process.env.LOCALAPPDATA, "YouTube-Study-Brave");
  if (!existsSync(join(root, "transcribe.py"))) throw Error("Run Setup-Brave.cmd first.");

  const environment = join(root, "whisper-env");
  const python = join(environment, "Scripts", "python.exe");
  if (!existsSync(python)) run("python", ["-m", "venv", environment]);
  // faster-whisper 1.2.1 still passes the metadata_errors option removed in PyAV 19.
  run(python, ["-m", "pip", "install", "faster-whisper==1.2.1", "av<19"]);
  run(python, ["-c", "from huggingface_hub import snapshot_download; import sys; " +
    "snapshot_download('Systran/faster-whisper-base', local_dir=sys.argv[1], " +
    "allow_patterns=['config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt'])", join(root, "whisper-base")]);
  console.log("Local Whisper is ready.");
} catch (error) {
  console.error(`Setup failed. ${error.message}`);
  process.exitCode = 1;
}
