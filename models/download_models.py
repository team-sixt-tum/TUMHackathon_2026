#!/usr/bin/env python3
"""Download curated Sixt-matching .glb car models from Sketchfab using the official API v3.

Usage:
    1. Get your free Sketchfab API token at https://sketchfab.com/settings/password
    2. Run:
         SKETCHFAB_API_TOKEN="your_token_here" python3 models/download_models.py
       Or pass --all to also download the extended exact-match models:
         SKETCHFAB_API_TOKEN="your_token_here" python3 models/download_models.py --all
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent

# (filename, sketchfab_uid, tier, description)
MODELS = [
    # --- Core Fleet (covers all 116 Sixt MCP offers across all 6 categories) ---
    ("2023_bmw_m2_g87_coupe.glb",          "7a608716b25b4589a8cc323e9cbd1e8d", "core", "BMW 2 Series Coupe (already in repo)"),
    ("2014_abarth_500.glb",                "a7fe3d6fa0a44c83a62f21853256d166", "core", "Fiat 500 / City Compact"),
    ("2025_vw_golf_r.glb",                 "9012258c3f4440919919cb23442ad507", "core", "VW Golf / Compact Hatch"),
    ("2020_bmw_m340i_g20.glb",             "69dbf0293c6f4959a90d5bd0d68e097f", "core", "BMW 3 Series / Midsize Sedan"),
    ("2025_bmw_m5_g90.glb",                "4ab34c43bada482b8e467be97ebaeba3", "core", "BMW M5 / Flagship Sedan"),
    ("2025_bmw_m4_competition.glb",        "f8141ecd755547989c9209784b71ad43", "core", "BMW 4 Series Coupe"),
    ("2020_bmw_m850i_gran_coupe.glb",      "6d51b027dba044a4aa6c93d11228f03f", "core", "BMW 8 Series Gran Coupe"),
    ("2021_vw_t_cross.glb",                "e7a833769e774e62a6500c294cb1aea6", "core", "VW T-Cross / Compact Crossover"),
    ("2024_vw_tiguan.glb",                 "0703b26f5c6446dabf1ab3caecce586f", "core", "VW Tiguan / Midsize SUV"),
    ("2024_bmw_x5.glb",                    "b453ba441ff04f9290955d09c3d46b9f", "core", "BMW X5 / Luxury SUV"),
    ("2023_bmw_x7_m60i.glb",               "5664218111d345c6b79c64ae48c6dd8b", "core", "BMW X7 M60 / Full-Size SUV"),
    ("2025_tesla_model_y.glb",             "619601e7800d418da5922c4fa7833f74", "core", "Tesla Model Y / Electric SUV"),
    ("2023_bmw_m3_touring.glb",            "f540fdbc0d93435d96ef354f01720dc0", "core", "BMW 3 Series Touring / Station Wagon"),
    ("2020_audi_rs6_avant.glb",            "980dbda2cbbb4bae8decaed2fa80aa0c", "core", "Audi A6 Avant / Station Wagon"),
    ("2019_mazda_mx5.glb",                 "a6b5e948430241008f3bee23c2f63624", "core", "Mazda MX-5 Roadster / Convertible"),
    ("2020_bmw_m8_convertible.glb",        "f7c1401ee5724e969db890c207fb099f", "core", "BMW 8 Series Convertible"),
    ("mercedes_v_class.glb",               "61583f5c172f4e25a963e52e1e67c11a", "core", "Mercedes-Benz V-Class / Large Van"),
    ("2021_vw_touran.glb",                 "08c95730ff9d49da868379641dd541a6", "core", "VW Touran / MPV"),

    # --- Extended Exact-Match Fleet (--all) ---
    ("2026_mercedes_cla_ev.glb",           "52c4a3cc5536425782e13bd8282f9d99", "extended", "Mercedes-Benz CLA EV"),
    ("2023_bmw_i7_g70.glb",                "07937cca69864dfe9f4b4ed235fc32f7", "extended", "BMW i7 / 7 Series"),
    ("2023_audi_rs3_sedan.glb",            "baeb16a9d4234577a0a2ebea8a9e380e", "extended", "Audi A3 Sedan"),
    ("2024_lucid_air.glb",                 "06159f1e901840e4ac938536fcd742e0", "extended", "Lucid Air"),
    ("2020_audi_rs7_sportback.glb",        "61dd9575a8c645558aa912042af0cfc1", "extended", "Audi A7 Sportback"),
    ("2024_mercedes_eqs.glb",              "b351c436890f4198b6aae86ffc9b0222", "extended", "Mercedes-Benz EQS"),
    ("2024_bmw_x3_m40i.glb",               "d35d04aac7f242d997af5d8d2d7fbeca", "extended", "BMW X3 M50"),
    ("2024_bmw_ix.glb",                    "b277d6b6109845ffb3cc5de325e71948", "extended", "BMW iX"),
    ("2016_range_rover_evoque.glb",        "dbc671780fd84291a829c3f8aeebd326", "extended", "Range Rover Evoque"),
    ("volvo_xc90.glb",                     "e91e35e356ea456ca2c682efe36360b2", "extended", "Volvo XC90"),
    ("2022_skoda_kodiaq.glb",              "ad0fb4edf2c245338ddfcc9639555584", "extended", "Skoda Kodiaq"),
    ("2020_mini_jcw.glb",                  "f8fa0409d83a4b099590dbcc7884a908", "extended", "MINI JCW"),
    ("2018_mercedes_e63_wagon.glb",        "da7dc289aeee4c8590762a1218b1bc6d", "extended", "Mercedes-Benz E-Class Estate"),
    ("2016_vw_passat_variant.glb",         "f946c79a2e534137a5ffd30aa0173566", "extended", "VW Passat / Arteon Estate"),
    ("2022_vw_caddy.glb",                  "b737cd468d114792aaee9e68480adfbb", "extended", "VW Caddy Maxi"),
]


def load_token() -> str:
    token = os.environ.get("SKETCHFAB_API_TOKEN", "").strip()
    if token:
        return token
    for env_file in (MODELS_DIR / ".env", MODELS_DIR.parent / ".env"):
        if env_file.exists():
            for line in env_file.read_text().splitlines():
                line = line.strip()
                if line.startswith("export "):
                    line = line[len("export "):].strip()
                if line.startswith("SKETCHFAB_API_TOKEN="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def download_one(filename: str, uid: str, desc: str, token: str, force: bool = False) -> tuple[str, str]:
    dest = MODELS_DIR / filename
    if dest.exists() and dest.stat().st_size > 10_000 and not force:
        return "skip", f"{filename} (already exists, {dest.stat().st_size / 1e6:.1f} MB)"

    api_url = f"https://api.sketchfab.com/v3/models/{uid}/download"
    headers = {
        "Authorization": f"Token {token}",
        "User-Agent": "sixt-fleet-downloader/1.0",
        "Accept": "application/json",
    }

    for attempt in range(4):
        try:
            req = urllib.request.Request(api_url, headers=headers)
            with urllib.request.urlopen(req, timeout=30) as resp:
                info = json.loads(resp.read().decode("utf-8"))
            break
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                wait = 5 * (attempt + 1)
                print(f"  [429] Rate limited on {filename}, retrying in {wait}s...", flush=True)
                time.sleep(wait)
                continue
            if e.code == 401:
                return "auth_error", "401 Unauthorized — check your SKETCHFAB_API_TOKEN"
            return "error", f"{filename}: HTTP {e.code} {e.reason}"
        except Exception as e:
            return "error", f"{filename}: {e}"
    else:
        return "error", f"{filename}: rate limit exceeded"

    glb_info = info.get("glb")
    if not glb_info or not glb_info.get("url"):
        return "error", f"{filename}: no GLB archive available (keys={list(info.keys())})"

    tmp = dest.with_suffix(".glb.part")
    try:
        dl_req = urllib.request.Request(glb_info["url"], headers={"User-Agent": "sixt-fleet-downloader/1.0"})
        with urllib.request.urlopen(dl_req, timeout=180) as r, open(tmp, "wb") as out:
            while True:
                chunk = r.read(1024 * 256)
                if not chunk:
                    break
                out.write(chunk)
        tmp.replace(dest)
        mb = dest.stat().st_size / (1024 * 1024)
        return "ok", f"{filename} ({mb:.1f} MB) — {desc}"
    except Exception as e:
        if tmp.exists():
            tmp.unlink()
        return "error", f"{filename}: download failed ({e})"


def main():
    parser = argparse.ArgumentParser(description="Download Sixt-matching Sketchfab GLBs into models/")
    parser.add_argument("--all", action="store_true", help="Include extended exact-match models (33 total instead of 18 core)")
    parser.add_argument("--force", action="store_true", help="Re-download existing files")
    args = parser.parse_args()

    token = load_token()
    if not token:
        print("Error: SKETCHFAB_API_TOKEN is not set.", file=sys.stderr)
        print("1. Get your free token at: https://sketchfab.com/settings/password", file=sys.stderr)
        print("2. Run: SKETCHFAB_API_TOKEN='YOUR_TOKEN' python3 models/download_models.py", file=sys.stderr)
        sys.exit(1)

    selected = [m for m in MODELS if args.all or m[2] == "core"]
    print(f"Downloading {len(selected)} models into {MODELS_DIR}...\n", flush=True)

    counts = {"ok": 0, "skip": 0, "error": 0}
    for i, (filename, uid, tier, desc) in enumerate(selected, 1):
        status, msg = download_one(filename, uid, desc, token, force=args.force)
        if status == "auth_error":
            print(f"[FAIL] {msg}", file=sys.stderr)
            sys.exit(2)
        counts[status] = counts.get(status, 0) + 1
        tag = {"ok": " OK ", "skip": "SKIP", "error": " ERR"}[status]
        print(f"[{i:2d}/{len(selected)}] [{tag}] {msg}", flush=True)
        if status == "ok":
            time.sleep(0.5)  # stay friendly with Sketchfab API rate limits

    print(f"\nDone: {counts['ok']} downloaded, {counts['skip']} skipped, {counts['error']} errors.")


if __name__ == "__main__":
    main()
