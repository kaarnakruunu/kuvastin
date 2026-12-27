#!/usr/bin/env python3
"""Nightly copy of the site's database to a private git repository of its own (BACKUP_REMOTE).

Every copy is a branch with one commit, named after its time. The newest KEEP stay and older ones are deleted, so the
repository does not grow and nothing is ever overwritten. Old branches go only after the new copy was read back.
  backup.py            make a copy
  backup.py --restore FILE [BRANCH]   fetch the newest copy (or BRANCH) into FILE, which must not exist
"""
import json
import lzma
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB = Path(os.environ.get("STATUS_DB", HERE / "data" / "status.db"))
REMOTE = os.environ.get("BACKUP_REMOTE", "")
DONE = DB.with_name("backup.json")        # when the last good copy was made; the site shows it
KEEP, NAME, FILE = 7, re.compile(r"^\d{4}-\d\d-\d\d-\d{4}$"), "status.db.xz"
WHO = {k: v for r in ("AUTHOR", "COMMITTER") for k, v in ((f"GIT_{r}_NAME", "kuvastin"), (f"GIT_{r}_EMAIL", "kuvastin@localhost"))}


def git(*args, cwd=None):
    p = subprocess.run(["git", *args], cwd=cwd, env={**os.environ, **WHO, "GIT_TERMINAL_PROMPT": "0"}, capture_output=True, text=True, timeout=300)
    if p.returncode:
        raise RuntimeError(f"git {args[0]} failed ({p.returncode}): {p.stderr.strip()}")
    return p.stdout


def copies():
    """Copies at the remote: {name: commit}, oldest first."""
    lines = (x.split("\trefs/heads/") for x in git("ls-remote", "--heads", REMOTE).splitlines())
    return dict(sorted((name, sha) for sha, name in lines if NAME.match(name)))


def counts(path):
    """Rows by table. Raises when the file is not a sound database of ours."""
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        if (says := db.execute("PRAGMA integrity_check").fetchone()[0]) != "ok":
            raise RuntimeError(f"damaged database: {says}")
        got = {t: db.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for (t,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchall()}
    finally:
        db.close()
    if not got.get("event") or not got.get("node"):
        raise RuntimeError("the database has no relays or events in it")
    return got


def fetch(name, out):
    """Reads one copy from the remote and unpacks it into `out`."""
    with tempfile.TemporaryDirectory(dir=DB.parent) as tmp:
        git("clone", "-q", "--depth", "1", "--branch", name, REMOTE, f"{tmp}/r")
        with lzma.open(f"{tmp}/r/{FILE}") as src, open(out, "xb") as dst:
            shutil.copyfileobj(src, dst)


def main():
    name = time.strftime("%Y-%m-%d-%H%M")
    with tempfile.TemporaryDirectory(dir=DB.parent) as tmp:
        repo, plain = Path(tmp, "r"), Path(tmp, "copy.db")
        repo.mkdir()
        live = sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=60)
        try:
            live.execute("VACUUM INTO ?", (str(plain),))      # one consistent moment, while the site keeps writing
        finally:
            live.close()
        rows = counts(plain)
        with open(plain, "rb") as src, lzma.open(repo / FILE, "wb", preset=6) as dst:
            shutil.copyfileobj(src, dst)
        size = (repo / FILE).stat().st_size
        git("init", "-q", "-b", name, cwd=repo)
        git("add", FILE, cwd=repo)
        git("commit", "-q", "-m", f"Kuvastin database, {name}: {json.dumps(rows)}", cwd=repo)
        git("push", "-q", REMOTE, f"refs/heads/{name}:refs/heads/{name}", cwd=repo)
        fetch(name, Path(tmp, "back.db"))
        if Path(tmp, "back.db").read_bytes() != plain.read_bytes():
            raise RuntimeError("the copy read back differs")
        kept = copies()
        if name not in kept:
            raise RuntimeError("the new copy is not listed at the remote")
        for old in list(kept)[:-KEEP]:
            git("push", "-q", "--delete", REMOTE, f"refs/heads/{old}", cwd=repo)
            del kept[old]
    part = DONE.with_suffix(".part")
    part.write_text(json.dumps({"t": int(time.time()), "name": name, "bytes": size, "copies": len(kept)}))
    part.replace(DONE)
    print(f"{name}: {size / 1e6:.1f} MB, read back and equal; {len(kept)} copies kept; rows {rows}")


if __name__ == "__main__":
    if not REMOTE:
        sys.exit("Set BACKUP_REMOTE to the address of an empty private git repository (see .env.example).")
    if sys.argv[1:2] == ["--restore"] and len(sys.argv) in (3, 4):
        pick = sys.argv[3] if len(sys.argv) == 4 else list(copies())[-1]
        fetch(pick, sys.argv[2])
        print(f"{pick} -> {sys.argv[2]}: {counts(sys.argv[2])}")
    elif len(sys.argv) == 1:
        main()
    else:
        sys.exit(__doc__)
