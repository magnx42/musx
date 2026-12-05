"""Télécharge le jeu de test À TRAVERS L'APP (recherche + téléchargement via son API), puis attend
la fin des analyses. Usage : uv run --project ../backend python download.py [--base URL]

Identifiants : MUSIX_BENCH_USER / MUSIX_BENCH_PASSWORD (par défaut le compte de dev).
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

import httpx
import yaml


def login(client: httpx.Client, base: str, user: str, password: str) -> None:
    token = client.get(f"{base}/api/auth/csrf").json()["csrf_token"]
    client.headers.update({"X-CSRF-Token": token, "Origin": base})
    response = client.post(f"{base}/api/auth/login", json={"username": user, "password": password})
    response.raise_for_status()
    client.headers["X-CSRF-Token"] = client.cookies.get("musix_csrf") or token


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://localhost:3000")
    args = parser.parse_args()
    here = Path(__file__).parent
    spec = yaml.safe_load((here / "tracks.yaml").read_text())["tracks"]
    user = os.environ.get("MUSIX_BENCH_USER", "musix")
    password = os.environ.get("MUSIX_BENCH_PASSWORD") or (here.parent / ".dev-data/dev-password.txt").read_text().strip()

    with httpx.Client(timeout=60) as client:
        login(client, args.base, user, password)
        for item in spec:
            results = client.get(f"{args.base}/api/search", params={"q": item["query"]}).json()
            if not results:
                print(f"  ✗ aucun résultat : {item['query']}")
                continue
            top = results[0]
            if top["track_id"]:
                print(f"  = déjà présent : {top['title']} ({top['kind']})")
                continue
            hint = {k: top[k] for k in ("title", "artists", "album", "duration_s", "thumbnail", "kind")}
            job = client.post(f"{args.base}/api/downloads", json={"youtube_id": top["youtube_id"], "hint": hint}).json()
            print(f"  + {top['title']} · {', '.join(top['artists'])} ({top['kind']}) → job {job['id']} {job['status']}")

        print("Attente des téléchargements…")
        while True:
            jobs = client.get(f"{args.base}/api/downloads").json()
            active = [j for j in jobs if j["status"] in ("queued", "downloading", "processing")]
            if not active:
                break
            time.sleep(3)
        errors = [j for j in jobs if j["status"] == "error"]
        for j in errors:
            print(f"  ✗ {j['title']} : {j['error']}")

        print("Attente des analyses…")
        for _ in range(240):
            tracks = client.get(f"{args.base}/api/tracks", params={"limit": 2000}).json()["items"]
            pending = [t for t in tracks if not t["analysis_version"]]
            if not pending:
                break
            time.sleep(5)
        tracks = client.get(f"{args.base}/api/tracks", params={"limit": 2000, "sort": "title"}).json()["items"]
        print(f"{len(tracks)} morceaux, {sum(1 for t in tracks if t['analysis_version'])} analysés")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
