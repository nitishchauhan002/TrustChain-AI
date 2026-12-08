import os, sys, tempfile, pathlib

_tmp = tempfile.mkdtemp()
os.environ["TRUSTCHAIN_IGNORE_DOTENV"] = "1"
os.environ["TRUSTCHAIN_DB"] = str(pathlib.Path(_tmp) / "test.db")
os.environ["TRUSTCHAIN_ENV"] = "development"
os.environ["GROQ_API_KEY"] = ""
os.environ["TRUSTCHAIN_LLM_ENABLED"] = "true"
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import pytest
from app import auth, db


@pytest.fixture(autouse=True)
def fresh():
    db.init()
    db.wipe(include_users=True)
    with auth._fails_lock:
        auth._fails.clear()
    yield
