import json
import sys

from faster_whisper import WhisperModel


def main():
    model_path, audio_path = sys.argv[1:]
    model = WhisperModel(model_path, device="cpu", compute_type="int8", local_files_only=True)
    segments, _ = model.transcribe(audio_path, beam_size=3, vad_filter=True)
    transcript = [{"time": segment.start, "text": segment.text.strip()}
                  for segment in segments if segment.text.strip()]
    sys.stdout.buffer.write(json.dumps(transcript, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
