from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import func, select

from tests.conftest import ROOT, evidence, request_fields
from ussd_app.application.ussd import ProtocolError, SessionService
from ussd_app.domain.menu import Choice, MenuConfig
from ussd_app.infrastructure.store import RelationalStore, responses, sessions


@pytest.mark.parametrize("currency", ["1", "2"])
def test_removing_configured_returns_keeps_unverified_branches_back_navigable(
    store, currency
):
    config = MenuConfig.model_validate_json(
        (ROOT / "menus/job_alert_currency_first.json").read_text()
    ).model_dump()
    for node in config["nodes"].values():
        node["choices"] = [
            choice for choice in node["choices"] if choice["input"] != "0"
        ]
    with pytest.raises(ValueError, match="path to an end-of-session"):
        MenuConfig.model_validate(config)
    config.update(automatic_return=True, return_label="Retour")
    menu = MenuConfig.model_validate(config)
    store.publish(menu, 1)
    service = SessionService(store)
    replies = [
        service.process(request_fields(sequence, value))
        for sequence, value in enumerate(["", currency, "1", "1"])
    ]
    for sequence, previous in enumerate(reversed(replies[:-1]), 4):
        assert service.process(request_fields(sequence, "0")) == previous
    assert all(
        choice.input != "0" for node in menu.nodes.values() for choice in node.choices
    )


def test_history_return_does_not_make_an_unvisited_parent_reachable(return_menu):
    config = return_menu.model_dump()
    config["nodes"]["orphan"] = {
        "title": "Unvisited parent",
        "choices": [{"input": "1", "label": "Shared", "target": "shared"}],
    }
    with pytest.raises(ValueError, match="reachable from the start"):
        MenuConfig.model_validate(config)


def test_automatic_return_cannot_escape_a_parent_with_a_blocked_zero_choice(
    return_menu,
):
    config = return_menu.model_dump()
    config["nodes"]["entry"]["choices"].append(
        {"input": "3", "label": "Finish", "target": "done"}
    )
    config["nodes"].pop("deep")
    config["nodes"]["shared"]["choices"] = [
        {"input": "9", "label": "Unverified", "target": None, "enabled": False}
    ]
    MenuConfig.model_validate(config)
    for node_id in ["left", "right"]:
        config["nodes"][node_id]["choices"].append(
            {"input": "0", "label": "Blocked", "target": None, "enabled": False}
        )
    with pytest.raises(ValueError, match="path to an end-of-session"):
        MenuConfig.model_validate(config)


def test_automatic_return_persists_history_and_retries_do_not_pop_twice(
    store, return_menu, tmp_path
):
    store.publish(return_menu, 1)
    service = SessionService(store)
    for sequence, value in enumerate(["", "2", "1", "1"]):
        service.process(request_fields(sequence, value))
    reopened = RelationalStore(tmp_path / "sessions.sqlite3", return_menu)
    try:
        restarted = SessionService(reopened)
        with ThreadPoolExecutor(max_workers=4) as executor:
            replies = list(
                executor.map(
                    lambda _: restarted.process(request_fields(4, "0")), range(8)
                )
            )
        assert all(reply == return_menu.render("shared") for reply in replies)
        with pytest.raises(ProtocolError, match="different request"):
            restarted.process(request_fields(4, "1"))
        assert restarted.process(request_fields(5, "0")) == return_menu.render("right")
        assert restarted.process(request_fields(6, "0")) == return_menu.render("entry")
    finally:
        reopened.close()


@pytest.mark.parametrize("input,parent", [("1", "left"), ("2", "right")])
def test_automatic_return_uses_the_actual_parent_not_a_static_target(
    store, return_menu, input, parent
):
    before = store.current_menu()
    draft = store.create_draft(return_menu, 1, "Return fixture", "test")
    assert store.current_menu() == before
    assert all(
        choice["input"] != "0"
        for node in draft["menu"]["nodes"].values()
        for choice in node["choices"]
    )
    store.publish_draft(draft["id"], "test")
    service = SessionService(store)
    entry = service.process(request_fields())
    assert entry == return_menu.render("entry")
    assert "0. Retour" not in entry["USSD_BODY"]
    service.process(request_fields(1, input))
    assert service.process(request_fields(2, "1"))["USSD_BODY"].endswith("0. Retour")
    assert service.process(request_fields(3, "0")) == return_menu.render(parent)
    assert service.process(request_fields(4, "0")) == return_menu.render("entry")
    terminal = service.process(request_fields(5, "9"))
    assert terminal == return_menu.render("done")
    assert "0. Retour" not in terminal["USSD_BODY"]
    with pytest.raises(ProtocolError, match="already closed"):
        service.process(request_fields(6, "0"))


def test_automatic_return_ignores_invalid_inputs_and_self_loops_and_resets(
    store, return_menu
):
    store.publish(return_menu, 1)
    service = SessionService(store)
    for sequence, value in enumerate(["", "1", "2", "bad"]):
        reply = service.process(request_fields(sequence, value))
    assert reply["USSD_BODY"].startswith("Invalid option.")
    assert service.process(request_fields(4, "0")) == return_menu.render("entry")
    for sequence, value in enumerate(["2", "1", "", "1"], 5):
        service.process(request_fields(sequence, value))
    assert service.process(request_fields(9, "0")) == return_menu.render("entry")


@pytest.mark.parametrize("enabled,target", [(True, "done"), (False, None)])
def test_explicit_zero_choices_keep_precedence_including_unsupported_choices(
    store, return_menu, enabled, target
):
    return_menu.nodes["shared"].choices.append(
        Choice(input="0", label="Existing zero", enabled=enabled, target=target)
    )
    store.publish(return_menu, 1)
    service = SessionService(store)
    for sequence, value in enumerate(["", "1", "1"]):
        reply = service.process(request_fields(sequence, value))
    assert reply["USSD_BODY"].endswith("0. Existing zero")
    assert "Retour" not in reply["USSD_BODY"]
    if enabled:
        assert service.process(request_fields(3, "0")) == return_menu.render("done")
    else:
        with pytest.raises(ProtocolError) as failure:
            service.process(request_fields(3, "0"))
        assert failure.value.code == 501


def test_enabling_return_does_not_change_pinned_legacy_sessions(store, menu):
    service = SessionService(store)
    service.process(request_fields())
    config = menu.model_copy(deep=True)
    config.automatic_return = True
    config.nodes["domain"].choices = [
        choice for choice in config.nodes["domain"].choices if choice.input != "0"
    ]
    store.publish(config, 1)
    assert service.process(request_fields(1, "1")) == menu.render("domain")
    service.process(request_fields(session_id="RETURN_SESSION"))
    assert service.process(request_fields(1, "1", "RETURN_SESSION"))[
        "USSD_BODY"
    ].endswith("0. Return")


def test_return_label_validation_includes_templates_and_rendered_length(return_menu):
    config = return_menu.model_dump()
    config["return_label"] = "{missing}"
    with pytest.raises(ValueError, match="Unknown shared value"):
        MenuConfig.model_validate(config)
    config["return_label"] = ""
    with pytest.raises(ValueError, match="return_label"):
        MenuConfig.model_validate(config)
    config["return_label"] = "x" * 256
    config["nodes"]["deep"]["title"] = "x" * 2048
    config["nodes"]["deep"]["choices"] = [
        {"input": str(index), "label": "x" * 256, "target": "done"}
        for index in range(1, 8)
    ]
    config["automatic_return"] = False
    MenuConfig.model_validate(config)
    config["automatic_return"] = True
    with pytest.raises(ValueError, match="exceeds 4096"):
        MenuConfig.model_validate(config)


def test_explicit_back_choices_unwind_history_without_creating_back_loops(
    store, return_menu
):
    return_menu.nodes["shared"].choices.append(
        Choice(input="0", label="Configured back", target="left")
    )
    store.publish(return_menu, 1)
    service = SessionService(store)
    for sequence, value in enumerate(["", "1", "1", "0", "1", "0"]):
        reply = service.process(request_fields(sequence, value))
    assert reply == return_menu.render("left")
    assert service.process(request_fields(6, "0")) == return_menu.render("entry")


def test_repeated_screen_visits_keep_recent_history_and_exhaust_to_entry(
    store, return_menu
):
    return_menu.nodes["deep"].choices.append(
        Choice(input="2", label="Shared again", target="shared")
    )
    store.publish(return_menu, 1)
    service = SessionService(store)
    path = ["", "1", "1"] + ["1", "2"] * 130
    for sequence, value in enumerate(path):
        service.process(request_fields(sequence, value))
    for offset in range(256):
        reply = service.process(request_fields(len(path) + offset, "0"))
        assert reply == return_menu.render("deep" if offset % 2 == 0 else "shared")
    assert service.process(request_fields(len(path) + 256, "0")) == (
        return_menu.render("entry")
    )


def test_node_names_persist_without_changing_ussd_text_or_publication(store, menu):
    before = store.current_menu()
    rendered = {node_id: menu.render(node_id) for node_id in menu.nodes}
    config = menu.model_copy(deep=True)
    config.nodes[config.start].name = "Currency selector {editor_only}"
    config = MenuConfig.model_validate(config.model_dump())
    draft = store.create_draft(config, before["version"], "Named nodes", "test")
    assert store.draft(draft["id"])["menu"]["nodes"][config.start]["name"] == (
        "Currency selector {editor_only}"
    )
    assert store.current_menu() == before
    assert {node_id: config.render(node_id) for node_id in config.nodes} == rendered
    published = store.publish_draft(draft["id"], "test")
    assert (
        published["menu"]["nodes"][config.start]["name"]
        == config.nodes[config.start].name
    )
    assert SessionService(store).process(request_fields()) == rendered[config.start]


@pytest.mark.parametrize("name", [123, None, "x" * 121])
def test_node_names_reject_invalid_metadata_without_requiring_legacy_names(menu, name):
    config = menu.model_dump()
    for node in config["nodes"].values():
        node.pop("name")
    assert MenuConfig.model_validate(config).nodes[menu.start].name == ""
    config["nodes"][menu.start]["name"] = name
    with pytest.raises(ValueError, match="name"):
        MenuConfig.model_validate(config)


@pytest.mark.parametrize("currency,code", [("1", "CDF"), ("2", "USD")])
def test_currency_first_configuration_retains_domain_and_currency_routes(
    store, currency, code
):
    config = MenuConfig.model_validate_json(
        (ROOT / "menus/job_alert_currency_first.json").read_text()
    )
    store.publish(config, 1)
    service = SessionService(store)
    replies = [
        service.process(request_fields(sequence, value))
        for sequence, value in enumerate(["", currency, "1", "1"])
    ]
    assert replies[0]["USSD_BODY"].startswith("Choisir la devise de paiement :")
    assert replies[1]["USSD_BODY"].startswith("Bienvenue sur JobAlert")
    assert replies[2]["USSD_BODY"].startswith("Choisissez votre domaine :")
    assert replies[3]["USSD_BODY"].startswith(
        f"Choisir la validite JobAlert ({code}) :"
    )
    if currency == "1":
        assert service.process(request_fields(4, "1"))["USSD_BODY"].endswith(
            "payer 1000 CDF."
        )
    else:
        with pytest.raises(ProtocolError) as failure:
            service.process(request_fields(4, "1"))
        assert failure.value.code == 501


@pytest.mark.parametrize("currency,other,code", [("1", "2", "USD"), ("2", "1", "CDF")])
def test_currency_first_back_navigation_retains_and_can_change_currency(
    store, currency, other, code
):
    config = MenuConfig.model_validate_json(
        (ROOT / "menus/job_alert_currency_first.json").read_text()
    )
    store.publish(config, 1)
    service = SessionService(store)
    replies = [
        service.process(request_fields(sequence, value))
        for sequence, value in enumerate(
            ["", "0", currency, "1", "0", "1", "1", "0", other, "1", "1"]
        )
    ]
    assert replies[1]["USSD_BODY"] == replies[0]["USSD_BODY"]
    assert replies[4]["USSD_BODY"] == replies[2]["USSD_BODY"]
    assert replies[6]["USSD_BODY"].startswith(
        f"Choisir la validite JobAlert ({'CDF' if currency == '1' else 'USD'}) :"
    )
    assert replies[7]["USSD_BODY"] == replies[0]["USSD_BODY"]
    assert replies[10]["USSD_BODY"].startswith(
        f"Choisir la validite JobAlert ({code}) :"
    )


def test_currency_first_draft_preserves_content_and_does_not_publish(store, menu):
    config = MenuConfig.model_validate_json(
        (ROOT / "menus/job_alert_currency_first.json").read_text()
    )
    assert config.variables == menu.variables
    for node_id, node in menu.nodes.items():
        changed = config.nodes[node_id]
        assert changed.title == node.title
        assert [
            (choice.input, choice.label, choice.enabled) for choice in changed.choices
        ] == [(choice.input, choice.label, choice.enabled) for choice in node.choices]
    published = store.current_menu()
    store.create_draft(
        config, published["version"], "JobAlert - Currency first", "test"
    )
    assert store.current_menu() == published
    assert (
        SessionService(store)
        .process(request_fields())["USSD_BODY"]
        .startswith("Bienvenue sur JobAlert")
    )


def test_every_captured_menu_and_navigation_response_matches(store):
    service = SessionService(store)
    for index, path in enumerate(evidence()["paths"]):
        for step in path["steps"]:
            actual = service.process(
                request_fields(
                    step["sequence"],
                    step["input"],
                    "DISCOVERY_TEST_" + str(index),
                )
            )
            assert actual == step["response"], path["label"]


def test_five_step_flow_replays_and_does_not_accept_pin(store):
    service = SessionService(store)
    replies = [
        service.process(request_fields(index, value))
        for index, value in enumerate(["", "1", "1", "1", "1"])
    ]
    assert replies[-1] == {
        "USSD_BODY": (
            "JobAlert : Entrez votre code secret PIN on l'ecran "
            "qui va s'afficher pour payer 1000 CDF."
        ),
        "END_OF_SESSION": "TRUE",
    }
    assert service.process(request_fields(4, "1")) == replies[-1]
    with pytest.raises(ProtocolError, match="already closed"):
        service.process(request_fields(5, "1234"))


def test_concurrent_duplicate_requests_are_cached_atomically(store):
    service = SessionService(store)
    service.process(request_fields())
    with ThreadPoolExecutor(max_workers=8) as executor:
        replies = list(
            executor.map(lambda _: service.process(request_fields(1, "1")), range(16))
        )
    assert all(reply == replies[0] for reply in replies)
    with store.engine.connect() as db:
        assert db.execute(select(func.count()).select_from(responses)).scalar_one() == 2
    with pytest.raises(ProtocolError, match="different request"):
        service.process(request_fields(1, "2"))


def test_isolation_sequence_validation_and_expiration(store):
    now = [100.0]
    service = SessionService(store, ttl_seconds=10, clock=lambda: now[0])
    service.process(request_fields())
    with pytest.raises(ProtocolError, match="different mobile"):
        service.process(request_fields(1, "1", phone="243000000002"))
    with pytest.raises(ProtocolError, match="increase by one"):
        service.process(request_fields(2, "1"))
    now[0] = 111.0
    service.process(request_fields(session_id="NEW"))
    with store.engine.connect() as db:
        assert db.execute(select(func.count()).select_from(sessions)).scalar_one() == 1
        assert db.execute(select(func.count()).select_from(responses)).scalar_one() == 1


def test_unverified_actions_are_not_invented(store):
    service = SessionService(store)
    service.process(request_fields())
    with pytest.raises(ProtocolError) as failure:
        service.process(request_fields(1, "2"))
    assert failure.value.code == 501


def test_publishing_does_not_change_active_sessions(store, menu):
    service = SessionService(store)
    service.process(request_fields())
    changed = menu.model_copy(deep=True)
    changed.variables["cdf_daily"] = "2000"
    store.publish(changed, 1)
    for session, expected in (
        ("TEST_SESSION", "1000 CDF"),
        ("NEW_VERSION", "2000 CDF"),
    ):
        if session == "NEW_VERSION":
            service.process(request_fields(session_id=session))
        for sequence in range(1, 5):
            reply = service.process(request_fields(sequence, "1", session))
        assert expected in reply["USSD_BODY"]
