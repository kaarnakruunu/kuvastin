"""SQLite: what CoreScope does not keep. It holds packets and hourly activity for 7 days (packetRetentionHours 168) and no state changes."""
import json
import sqlite3
import threading

SCHEMA = """
CREATE TABLE IF NOT EXISTS node(key TEXT PRIMARY KEY, name TEXT, role TEXT, status TEXT, since INTEGER, saved INTEGER, json TEXT);
CREATE TABLE IF NOT EXISTS node_day(key TEXT, day TEXT, polls INTEGER, good INTEGER, bad INTEGER, relayed INTEGER, links INTEGER,
  noise REAL, battery INTEGER, PRIMARY KEY(key, day));
CREATE TABLE IF NOT EXISTS signal_day(key TEXT, day TEXT, station TEXT, n INTEGER, snr REAL, PRIMARY KEY(key, day, station));
CREATE TABLE IF NOT EXISTS event(id INTEGER PRIMARY KEY, t INTEGER, key TEXT, kind TEXT, text TEXT);
CREATE INDEX IF NOT EXISTS event_key ON event(key, t);
CREATE TABLE IF NOT EXISTS edge(a TEXT, b TEXT, first INTEGER, last INTEGER, PRIMARY KEY(a, b));
CREATE TABLE IF NOT EXISTS message(id TEXT PRIMARY KEY, channel TEXT, t INTEGER, sender TEXT, text TEXT, hops INTEGER, stations TEXT,
  repeats INTEGER, scope TEXT, path_bytes INTEGER);
CREATE INDEX IF NOT EXISTS message_channel ON message(channel, t);
CREATE INDEX IF NOT EXISTS message_sender ON message(sender COLLATE NOCASE, t);
CREATE TABLE IF NOT EXISTS reach(key TEXT PRIMARY KEY, t INTEGER, json TEXT);
CREATE TABLE IF NOT EXISTS reach_by(src TEXT, key TEXT, t INTEGER, json TEXT, PRIMARY KEY(src, key));
INSERT INTO reach_by SELECT 'fi', key, t, json FROM reach WHERE NOT EXISTS (SELECT 1 FROM reach_by);
CREATE TABLE IF NOT EXISTS ground(k TEXT PRIMARY KEY, t INTEGER, json TEXT);
CREATE TABLE IF NOT EXISTS ground_link(a TEXT, b TEXT, sig TEXT, t INTEGER, json TEXT, PRIMARY KEY(a, b));
CREATE TABLE IF NOT EXISTS height(key TEXT PRIMARY KEY, m INTEGER, t INTEGER);
CREATE TABLE IF NOT EXISTS height_log(id INTEGER PRIMARY KEY, t INTEGER, key TEXT, was INTEGER, m INTEGER);
CREATE INDEX IF NOT EXISTS height_log_key ON height_log(key, id);
CREATE TABLE IF NOT EXISTS claim(secret TEXT PRIMARY KEY, key TEXT, code TEXT, m INTEGER, t INTEGER);
CREATE TABLE IF NOT EXISTS owner(key TEXT PRIMARY KEY, secret TEXT, t INTEGER);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT);
"""


# Added after the first release: name and type, for databases made before.
NEWER = {"node_day": {"battery_low": "INTEGER", "clock": "REAL", "unmarked": "REAL"}}


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.executescript(SCHEMA)
        for table, columns in NEWER.items():
            have = {r["name"] for r in self.db.execute(f"PRAGMA table_info({table})")}
            for name, kind in columns.items():
                if name not in have:
                    self.db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {kind}")
        self.lock = threading.RLock()

    def rows(self, sql, *args):
        with self.lock:
            return [dict(r) for r in self.db.execute(sql, args)]

    def meta(self, key, default=None):
        found = self.rows("SELECT v FROM meta WHERE k=?", key)
        return json.loads(found[0]["v"]) if found else default

    def set_meta(self, key, value):
        self.db.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (key, json.dumps(value)))

    def event(self, t, key, kind, text):
        self.db.execute("INSERT INTO event(t,key,kind,text) VALUES(?,?,?,?)", (int(t), key, kind, text))
