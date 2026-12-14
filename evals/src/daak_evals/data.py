"""Where BIRD data lives on disk, and loading the questions."""

import json
from dataclasses import dataclass
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = REPO_ROOT / "data" / "bird"
QUESTIONS_PATH = DATA_DIR / "mini_dev_sqlite.jsonl"
DATABASES_DIR = DATA_DIR / "databases"


@dataclass(frozen=True)
class Question:
    question_id: int
    db_id: str
    question: str
    evidence: str  # BIRD's "external knowledge" hint, e.g. how a metric is defined
    gold_sql: str
    difficulty: str  # simple | moderate | challenging


def load_questions(path: Path = QUESTIONS_PATH) -> list[Question]:
    if not path.exists():
        raise FileNotFoundError(f"{path} not found. Run `uv run daak-download` first.")
    questions = []
    with path.open() as f:
        for line in f:
            if not line.strip():
                continue
            row = json.loads(line)
            questions.append(
                Question(
                    question_id=row["question_id"],
                    db_id=row["db_id"],
                    question=row["question"],
                    evidence=row.get("evidence") or "",
                    gold_sql=row["SQL"],
                    difficulty=row["difficulty"],
                )
            )
    return questions


def database_path(db_id: str) -> Path:
    return DATABASES_DIR / db_id / f"{db_id}.sqlite"
