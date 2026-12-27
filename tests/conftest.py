"""Tests never touch the running site's database: this is set before any test file imports app.main."""
import os
import tempfile

os.environ["STATUS_DB"] = os.path.join(tempfile.mkdtemp(prefix="kuvastin-test-"), "test.db")
