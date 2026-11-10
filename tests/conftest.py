import json
from pathlib import Path

import pytest

from ussd_app.domain.menu import MenuConfig
from ussd_app.infrastructure.store import RelationalStore

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def menu():
    return MenuConfig.model_validate_json((ROOT / "menus/default.json").read_text())


@pytest.fixture
def store(tmp_path, menu):
    result = RelationalStore(tmp_path / "sessions.sqlite3", menu)
    yield result
    result.close()


@pytest.fixture
def return_menu():
    return MenuConfig.model_validate(
        {
            "name": "Automatic Return fixture",
            "start": "entry",
            "invalid_choice_text": "Invalid option.",
            "closing_text": "Goodbye.",
            "automatic_return": True,
            "return_label": "Retour",
            "variables": {"price": "1"},
            "nodes": {
                "entry": {
                    "title": "Entry",
                    "choices": [
                        {"input": "1", "label": "Left", "target": "left"},
                        {"input": "2", "label": "Right", "target": "right"},
                        {"input": "9", "label": "Finish", "target": "done"},
                    ],
                },
                "left": {
                    "title": "Left",
                    "choices": [
                        {"input": "1", "label": "Shared", "target": "shared"},
                        {"input": "2", "label": "Stay", "target": "left"},
                    ],
                },
                "right": {
                    "title": "Right",
                    "choices": [{"input": "1", "label": "Shared", "target": "shared"}],
                },
                "shared": {
                    "title": "Shared {price}",
                    "choices": [{"input": "1", "label": "Deep", "target": "deep"}],
                },
                "deep": {
                    "title": "Deep",
                    "choices": [{"input": "1", "label": "Finish", "target": "done"}],
                },
                "done": {"title": "Done", "end_of_session": True, "choices": []},
            },
        }
    )


def request_fields(
    sequence=0, body="", session_id="TEST_SESSION", phone="243000000001"
):
    return {
        "SEQUENCE": str(sequence),
        "END_OF_SESSION": "FALSE",
        "LANGUAGE": "ENG",
        "SESSION_ID": session_id,
        "SERVICE_KEY": "4308",
        "USSD_BODY": body,
        "MOBILE_NUMBER": phone,
    }


def evidence():
    return json.loads((ROOT / "menus/discovery.json").read_text())
