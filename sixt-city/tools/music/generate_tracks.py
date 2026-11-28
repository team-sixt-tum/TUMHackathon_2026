#!/usr/bin/env python3
"""Generate the SIXT FM radio songs with Google Lyria (Gemini API).

Reads src/config/radioPlaylist.json and writes one MP3 per track to
public/audio/sixt-fm/. Tracks whose file already exists are skipped, so the
script can be re-run after a failure. Pass --force to regenerate everything,
or --only 3 to (re)generate a single track by its position (1-based).

The API key is read from the GEMINI_API_KEY environment variable or from
tools/music/.env (a line GEMINI_API_KEY=...; that file is gitignored).

Usage (from the sixt-city folder):
    python3 tools/music/generate_tracks.py
    python3 tools/music/generate_tracks.py --only 4 --force

Cost: Lyria 3.5 is billed per song (no free tier). Check current pricing at
https://ai.google.dev/gemini-api/docs/pricing before running.
"""

import argparse
import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLAYLIST = ROOT / "src" / "config" / "radioPlaylist.json"
OUT_DIR = ROOT / "public" / "audio" / "sixt-fm"
ENV_FILE = Path(__file__).resolve().parent / ".env"

ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions"
API_REVISION = "2026-05-20"
DEFAULT_MODEL = "lyria-3.5"
TIMEOUT_S = 600


def load_api_key() -> str:
    key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not key and ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            name, _, value = line.partition("=")
            if name.strip() == "GEMINI_API_KEY":
                key = value.strip().strip('"').strip("'")
    if not key:
        sys.exit(
            "No API key. Set GEMINI_API_KEY or put GEMINI_API_KEY=... into "
            f"{ENV_FILE.relative_to(ROOT)}"
        )
    return key


def find_audio(node: object) -> tuple[str, str] | None:
    """Return (base64 data, mime type) of the first audio block in the response."""
    if isinstance(node, dict):
        if node.get("type") == "audio" and isinstance(node.get("data"), str):
            mime = node.get("mime_type") or node.get("mimeType") or "audio/mpeg"
            return node["data"], mime
        for value in node.values():
            found = find_audio(value)
            if found:
                return found
    elif isinstance(node, list):
        for item in node:
            found = find_audio(item)
            if found:
                return found
    return None


def generate(key: str, model: str, prompt: str) -> tuple[bytes, str]:
    body = json.dumps({"model": model, "input": prompt}).encode("utf-8")
    request = urllib.request.Request(
        ENDPOINT,
        data=body,
        method="POST",
        headers={
            "x-goog-api-key": key,
            "Api-Revision": API_REVISION,
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:
        payload = json.loads(response.read().decode("utf-8"))
    found = find_audio(payload)
    if not found:
        summary = json.dumps(payload)[:800]
        raise RuntimeError(f"No audio in response: {summary}")
    data, mime = found
    return base64.b64decode(data), mime


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--force", action="store_true", help="regenerate existing files"
    )
    parser.add_argument("--only", type=int, help="only this track number (1-based)")
    parser.add_argument(
        "--model", default=DEFAULT_MODEL, help=f"default {DEFAULT_MODEL}"
    )
    args = parser.parse_args()

    tracks = json.loads(PLAYLIST.read_text(encoding="utf-8"))["tracks"]
    key = load_api_key()
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    failed = []
    for number, track in enumerate(tracks, start=1):
        if args.only and number != args.only:
            continue
        target = OUT_DIR / track["file"]
        if target.exists() and not args.force:
            print(f"[{number:02d}] skip, exists: {target.name}")
            continue
        print(f"[{number:02d}] generating '{track['title']}' ...", flush=True)
        started = time.time()
        try:
            audio, mime = generate(key, args.model, track["prompt"])
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", "replace")[:800]
            print(f"     failed: HTTP {err.code} {detail}")
            failed.append(number)
            continue
        except (urllib.error.URLError, RuntimeError, TimeoutError) as err:
            print(f"     failed: {err}")
            failed.append(number)
            continue
        if "mpeg" not in mime and "mp3" not in mime:
            print(f"     note: API returned {mime}, saved under the .mp3 name anyway")
        target.write_bytes(audio)
        took = time.time() - started
        print(f"     saved {target.name} ({len(audio) / 1e6:.1f} MB, {took:.0f}s)")

    if failed:
        print(f"\nFailed tracks: {failed}. Re-run the script to retry them.")
        sys.exit(1)
    print("\nDone.")


if __name__ == "__main__":
    main()
