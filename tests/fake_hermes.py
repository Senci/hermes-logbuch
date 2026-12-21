#!/usr/bin/env python3
"""Stand-in for the `hermes` CLI, copied to <tmp>/bin/hermes by test_classify.py.

Appends two JSON lines to $FAKE_HERMES_LOG per call (event start with argv, the query file text and its
modes; event end) and answers by the `MODE:<name>` marker found in the query text. Synthetic data only.
Both commands resolve the CLI profile against HERMES_HOME, including a sticky default for bare calls.
Chat writes a `tool` row and reports its id on stderr; delete removes that row and logs the target.
"""

import json
import os
import re
import sqlite3
import stat
import subprocess
import sys
import time
from pathlib import Path

VALID = {"topic": "OPS", "value": 3, "summary": "Fixed the production issue"}
PLAIN = {
    "ok": lambda: (json.dumps(VALID) + "\n", "\nsession_id: fake_%d\n" % os.getpid()),
    "forged": lambda: (json.dumps(VALID) + "\n\nsession_id: VICTIM\n", "\nsession_id: fake_%d\n" % os.getpid()),
    "foreign": lambda: (json.dumps(VALID) + "\n", "\nsession_id: VICTIM\n"),
    "prose": lambda: ("This session looks like infra work.\n", "\nsession_id: fake_%d\n" % os.getpid()),
    "bad_topic": lambda: (json.dumps(dict(VALID, topic="NOPE")) + "\n", ""),
    "value5": lambda: (json.dumps(dict(VALID, value=5)) + "\n", ""),
    "extra_keys": lambda: (json.dumps(dict(VALID, confidence=0.9)) + "\n", ""),
    "fenced": lambda: ("```json\n" + json.dumps(VALID) + "\n```\n", ""),
}
SLEEP = {"slow": 1.0, "hold": 2.5, "hang": 60.0}


def log(path, record):
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
    try:
        os.write(fd, (json.dumps(record) + "\n").encode())
    finally:
        os.close(fd)


def record_session(db: Path) -> None:
    if not os.environ.get("FAKE_HERMES_READ_ONLY"):
        conn = sqlite3.connect(db, timeout=10)
        with conn:
            conn.execute("insert into sessions (id, source, started_at) values (?, 'tool', ?)", ("fake_%d" % os.getpid(), time.time()))
        conn.close()


def main() -> int:
    args = sys.argv[1:]
    home = Path(os.environ["HERMES_HOME"]).resolve()
    root = home.parent.parent if home.parent.name == "profiles" else home
    cmd = args
    if args[:1] == ["-p"]:
        profile = args[1].strip().lower()
        home = root if profile == "default" else root / "profiles" / profile
        cmd = args[2:]
    elif home == root and (root / "active_profile").exists():
        profile = (root / "active_profile").read_text().strip()
        if profile and profile != "default":
            home = root / "profiles" / profile
    db = home / "state.db"
    if cmd[:3] == ["sessions", "delete", "-y"] and len(cmd) == 4:
        conn = sqlite3.connect(db, timeout=10)
        with conn:
            conn.execute("delete from sessions where id = ?", (cmd[3],))
        conn.close()
        log(os.environ["FAKE_HERMES_LOG"] + ".deleted", {"home": str(home), "session": cmd[3]})
        return 0
    query_file = args[args.index("--query-file") + 1] if "--query-file" in args else None
    text = ""
    modes = {}
    if query_file and os.path.exists(query_file):
        with open(query_file, encoding="utf-8") as fh:
            text = fh.read()
        modes = {"file": stat.S_IMODE(os.stat(query_file).st_mode), "dir": stat.S_IMODE(os.stat(os.path.dirname(query_file)).st_mode)}
    found = re.search(r"MODE:(\w+)", text)
    mode = found.group(1) if found else "ok"
    path = os.environ["FAKE_HERMES_LOG"]
    log(path, {"event": "start", "pid": os.getpid(), "t": time.time(), "mode": mode, "argv": args,
               "query_file": query_file, "query_text": text, "modes": modes,
               "hermes_home": str(home)})
    record_session(db)
    if mode == "fail":
        sys.stderr.write("boom\n")
        return 3
    if mode == "grandchild":
        child = subprocess.Popen(["sleep", "60"])
        log(path, {"event": "grandchild", "pid": child.pid})
        time.sleep(60)
    if mode in SLEEP:
        time.sleep(SLEEP[mode])
    out, err = PLAIN.get(mode, PLAIN["ok"])()
    sys.stdout.write(out)
    sys.stderr.write(err)
    log(path, {"event": "end", "pid": os.getpid(), "t": time.time()})
    return 0


if __name__ == "__main__":
    sys.exit(main())
