r"""Listen to one audio file and write every word it hears, with times, as JSON.

    audio\.venv\Scripts\python.exe audio\transcribe.py chapter01.mp3 out.json [--model medium.en] [--device cuda|cpu]

The JSON is {"duration": seconds, "words": [[word, start, end], ...]}. It is only a rough guess at the words:
pb_public/align.js (in the teacher's browser) matches it to the book's real text, and only the times are kept.
Nothing is sent anywhere: the speech model runs on this computer.
"""
import argparse
import glob
import json
import os
import sys


def add_cuda_libraries():
    # The pip packages nvidia-cublas-cu12 and nvidia-cudnn-cu12 keep their DLLs inside site-packages; Windows needs to be told.
    for base in sys.path:
        for folder in glob.glob(os.path.join(base, "nvidia", "*", "bin")):
            try:
                os.add_dll_directory(folder)
            except (OSError, AttributeError):
                pass
            os.environ["PATH"] = folder + os.pathsep + os.environ.get("PATH", "")


def load_audio(path):
    # Decoded here, not by faster-whisper, because its own decoder call does not fit every PyAV version.
    import av
    import numpy as np

    chunks = []
    with av.open(path) as container:
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in container.decode(stream):
            out = resampler.resample(frame)
            for f in (out if isinstance(out, list) else [out]):
                if f is not None:
                    chunks.append(f.to_ndarray().reshape(-1))
        try:
            out = resampler.resample(None)   # the last few samples
            for f in (out if isinstance(out, list) else [out]):
                if f is not None:
                    chunks.append(f.to_ndarray().reshape(-1))
        except Exception:
            pass
    audio = np.concatenate(chunks).astype(np.float32) / 32768.0
    return audio, len(audio) / 16000.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio", nargs="?")
    ap.add_argument("out", nargs="?")
    ap.add_argument("--serve", action="store_true")
    ap.add_argument("--model", default="medium.en")
    ap.add_argument("--device", default="cuda")
    args = ap.parse_args()

    add_cuda_libraries()
    from faster_whisper import WhisperModel

    try:
        model = WhisperModel(args.model, device=args.device, compute_type="float16" if args.device == "cuda" else "int8")
    except Exception as e:  # no usable GPU: say so, and fall back
        print("GPU not usable (%s). Using the processor instead; this is much slower." % e, file=sys.stderr)
        model = WhisperModel(args.model, device="cpu", compute_type="int8")

    if args.serve:
        sys.stdin.reconfigure(encoding="utf-8")   # paths come in as UTF-8
        sys.stdout.reconfigure(encoding="utf-8")
        # Keeps the speech model loaded. One JSON line in: {"id", "file", "out"}. One JSON line out: {"id", "ok"} or {"id", "ok": false, "error"}.
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            job = json.loads(line)
            try:
                transcribe_file(model, job["file"], job["out"])
                print(json.dumps({"id": job["id"], "ok": True}), flush=True)
            except Exception as e:
                print(json.dumps({"id": job["id"], "ok": False, "error": "Could not listen to that file: %s" % e}), flush=True)
        return

    words, duration = transcribe_file(model, args.audio, args.out)
    print("%d words, %.1f minutes" % (words, duration / 60))


def transcribe_file(model, path, out):
    audio, duration = load_audio(path)
    segments, info = model.transcribe(
        audio,
        language="en",
        word_timestamps=True,
        condition_on_previous_text=False,   # stops one mistake carrying into the next sentence
        vad_filter=False,
        beam_size=5,
    )
    words = []
    for seg in segments:
        for w in seg.words or []:
            text = w.word.strip()
            if text:
                words.append([text, round(w.start, 3), round(w.end, 3)])
    with open(out, "w", encoding="utf-8") as f:
        json.dump({"duration": round(duration, 3), "words": words}, f)
    return len(words), duration


if __name__ == "__main__":
    main()
