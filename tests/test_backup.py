import sqlite3
import subprocess

import pytest

import backup


@pytest.fixture
def place(tmp_path, monkeypatch):
    remote, db = tmp_path / "remote.git", tmp_path / "data" / "status.db"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", remote], check=True)
    db.parent.mkdir()
    c = sqlite3.connect(db)
    c.execute("PRAGMA journal_mode=WAL")
    c.executescript("CREATE TABLE node(key TEXT); CREATE TABLE event(id INTEGER); INSERT INTO node VALUES('a'); INSERT INTO event VALUES(1)")
    monkeypatch.setattr(backup, "REMOTE", str(remote))
    monkeypatch.setattr(backup, "DB", db)
    monkeypatch.setattr(backup, "DONE", db.with_name("backup.json"))
    yield c, remote, tmp_path
    c.close()


def names(monkeypatch, *all_):
    it = iter(all_)
    monkeypatch.setattr(backup.time, "strftime", lambda _f: next(it))


def test_copy_restore_and_only_the_newest_stay(place, monkeypatch):
    c, remote, tmp = place
    subprocess.run(["git", "clone", "-q", remote, tmp / "w"], check=True, capture_output=True)
    subprocess.run("git -c user.name=t -c user.email=t@t commit -q --allow-empty -m readme && git push -q origin HEAD:main HEAD:keep-me", shell=True, cwd=tmp / "w", check=True)
    days = [f"2026-12-{d:02}-0420" for d in range(1, 10)]
    names(monkeypatch, *days)
    for i in range(9):
        c.execute("INSERT INTO event VALUES(?)", (i,))        # still in the write-ahead log: the copy must have it all the same
        c.commit()
        backup.main()
    assert list(backup.copies()) == days[-7:]
    heads = subprocess.run(["git", "--git-dir", remote, "branch", "--format=%(refname:short)"], capture_output=True, text=True, check=True).stdout.split()
    assert {"main", "keep-me"} <= set(heads)
    backup.fetch(days[-1], tmp / "back.db")
    assert backup.counts(tmp / "back.db") == {"node": 1, "event": 10}
    with pytest.raises(FileExistsError):
        backup.fetch(days[-1], tmp / "back.db")
    assert not [p for p in backup.DB.parent.iterdir() if p.is_dir()]


def test_nothing_is_deleted_or_reported_when_the_copy_fails(place, monkeypatch):
    c, _, _ = place
    names(monkeypatch, "2026-12-01-0420", "2026-12-02-0420")
    backup.main()
    before = backup.DONE.read_text()
    c.execute("DELETE FROM event")
    c.commit()
    with pytest.raises(RuntimeError, match="no relays or events"):
        backup.main()
    assert list(backup.copies()) == ["2026-12-01-0420"] and backup.DONE.read_text() == before
    monkeypatch.setattr(backup, "REMOTE", "/nowhere.git")
    with pytest.raises(RuntimeError, match="git"):
        backup.copies()
