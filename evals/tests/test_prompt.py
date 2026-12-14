from daak_evals.data import Question
from daak_evals.prompt import build_prompt, extract_sql


def q(evidence=""):
    return Question(1, "db", "How many schools?", evidence, "SELECT 1", "simple")


def test_extract_from_sql_fence():
    assert extract_sql("Reasoning...\n```sql\nSELECT 1;\n```\nDone.") == "SELECT 1"


def test_extract_takes_last_block():
    reply = "Draft:\n```sql\nSELECT 1\n```\nBetter:\n```sql\nSELECT 2\n```"
    assert extract_sql(reply) == "SELECT 2"


def test_extract_plain_fence():
    assert extract_sql("```\nSELECT 3\n```") == "SELECT 3"


def test_extract_without_fence_uses_whole_reply():
    assert extract_sql("SELECT 4;") == "SELECT 4"


def test_extract_drops_think_tags():
    reply = "<think>maybe ```sql\nSELECT 0\n```</think>\n```sql\nSELECT 5\n```"
    assert extract_sql(reply) == "SELECT 5"


def test_prompt_includes_hint_when_present():
    assert "Hint: count rows" in build_prompt(q("count rows"), "CREATE TABLE t (x);")


def test_prompt_has_no_hint_line_when_empty():
    assert "Hint:" not in build_prompt(q(), "CREATE TABLE t (x);")
