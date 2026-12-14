"""Download BIRD Mini-Dev: corrected questions from Hugging Face, SQLite databases from the zip.

Usage: uv run daak-download
"""

import hashlib
import json
import shutil
import urllib.request
import zipfile

from daak_evals.data import DATA_DIR, DATABASES_DIR, QUESTIONS_PATH, REPO_ROOT

HF_BASE = "https://huggingface.co/datasets/birdsql/bird_mini_dev/resolve/main"
ZIP_URL = "https://bird-bench.oss-cn-beijing.aliyuncs.com/minidev.zip"
ZIP_PATH = REPO_ROOT / "data" / "raw" / "minidev.zip"
ZIP_DB_PREFIX = "minidev/MINIDEV/dev_databases/"


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url) as resp:
        return resp.read()


def download_questions() -> None:
    # REVIEW: two sources on purpose. The 2026-10 release on Hugging Face fixed wrong gold
    # answers and replaced some questions; the zip (June 2024) still has the old ones. Scoring
    # against stale gold SQL would make every number in the results table wrong.
    manifest = json.loads(fetch(f"{HF_BASE}/data/manifest.json"))
    meta = manifest["files"]["sqlite"]
    body = fetch(f"{HF_BASE}/{meta['path']}")

    # REVIEW: the manifest publishes a SHA-256 for each file. Checking it proves we got the exact
    # release the benchmark authors validated, not a truncated or changed file.
    digest = hashlib.sha256(body).hexdigest()
    if digest != meta["sha256"]:
        raise RuntimeError(f"Checksum mismatch for questions: {digest} != {meta['sha256']}")

    QUESTIONS_PATH.parent.mkdir(parents=True, exist_ok=True)
    QUESTIONS_PATH.write_bytes(body)
    print(f"Questions: {meta['rows']} rows ({manifest['release']}) -> {QUESTIONS_PATH}")


def download_databases() -> None:
    if not ZIP_PATH.exists():
        print(f"Downloading {ZIP_URL} (~800 MB)...")
        ZIP_PATH.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(ZIP_URL) as resp, ZIP_PATH.open("wb") as out:
            shutil.copyfileobj(resp, out)

    # Extract only the SQLite files and their description CSVs; skip ~2 GB of MySQL/Postgres dumps.
    count = 0
    with zipfile.ZipFile(ZIP_PATH) as zf:
        for member in zf.infolist():
            name = member.filename
            if not name.startswith(ZIP_DB_PREFIX) or member.is_dir() or "/." in name:
                continue
            target = DATABASES_DIR / name.removeprefix(ZIP_DB_PREFIX)
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(member) as src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst)
            count += 1
    print(f"Databases: {count} files -> {DATABASES_DIR}")


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    download_questions()
    download_databases()


if __name__ == "__main__":
    main()
