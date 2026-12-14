import json
import sqlite3
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from daak_evals import scoring
from daak_evals.agent_client import AgentClient, AgentReply
from daak_evals.data import Question
from daak_evals.run_agent import score_one

Q = Question(1, "toy", "How many schools?", "", "SELECT COUNT(*) FROM schools", "simple")


@pytest.fixture(autouse=True)
def toy_db(tmp_path, monkeypatch):
    path = tmp_path / "toy.sqlite"
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE schools (id INTEGER)")
    conn.executemany("INSERT INTO schools VALUES (?)", [(1,), (2,), (3,)])
    conn.commit()
    conn.close()
    monkeypatch.setattr(scoring, "database_path", lambda db_id: path)


def reply(**kw) -> AgentReply:
    base = dict(sql="", answer="", stop_reason="answered", error=None, turns=3,
                prompt_tokens=900, completion_tokens=90, cost_usd=0.002, latency_s=4.0, raw={})
    return AgentReply(**(base | kw))


class FakeClient:
    def __init__(self, r):
        self.r = r

    def ask(self, q):
        if isinstance(self.r, Exception):
            raise self.r
        return self.r


def test_correct_sql_scores_and_keeps_agent_stats():
    o = score_one(FakeClient(reply(sql="SELECT COUNT(id) FROM schools")), Q)
    assert o.correct and o.error is None
    assert (o.turns, o.stop_reason, o.cost_usd) == (3, "answered", 0.002)


def test_wrong_sql_scores_zero():
    o = score_one(FakeClient(reply(sql="SELECT COUNT(*) - 1 FROM schools")), Q)
    assert not o.correct


def test_no_sql_is_wrong_and_says_why():
    o = score_one(FakeClient(reply(stop_reason="max_turns", sql="")), Q)
    assert not o.correct
    assert o.error == "agent: no SQL (max_turns)"


def test_model_failure_keeps_cost():
    o = score_one(FakeClient(reply(stop_reason="error", error="HTTP 503", sql="SELECT 1")), Q)
    assert not o.correct
    assert o.error == "agent: HTTP 503"
    assert o.cost_usd == 0.002


def test_agent_down_is_counted_not_raised():
    o = score_one(FakeClient(ConnectionRefusedError("refused")), Q)
    assert not o.correct and o.error.startswith("agent:")


@pytest.fixture
def agent_server():
    """A real HTTP server on a free port that answers /ask like the agent does."""
    seen = {}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            seen["body"] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            status = 502 if seen["body"]["db_id"] == "down" else 200
            payload = {"sql": "SELECT 1", "answer": "1", "stop_reason": "error" if status == 502 else "answered",
                       "error": "HTTP 503" if status == 502 else None, "turns": 2,
                       "usage": {"prompt_tokens": 10, "completion_tokens": 2, "cost_usd": 0.5}}
            data = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):  # keep test output quiet
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", seen
    server.shutdown()


def test_client_sends_question_and_parses_reply(agent_server):
    url, seen = agent_server
    r = AgentClient(url, "some/model").ask(Question(1, "toy", "q?", "a hint", "", "simple"))
    assert seen["body"] == {"question": "q?", "db_id": "toy", "model": "some/model", "evidence": "a hint"}
    assert (r.sql, r.turns, r.prompt_tokens, r.cost_usd) == ("SELECT 1", 2, 10, 0.5)


def test_client_reads_502_body(agent_server):
    url, _ = agent_server
    r = AgentClient(url, "m").ask(Question(1, "down", "q?", "", "", "simple"))
    assert (r.stop_reason, r.error, r.cost_usd) == ("error", "HTTP 503", 0.5)
