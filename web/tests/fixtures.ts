import type { MenuConfig } from "../lib/menu";

// Deterministic test-only configuration. Never used by production code.
export function fixtureMenu(): MenuConfig {
  return {
    name: "Testing workspace",
    start: "entry",
    invalid_choice_text: "Fixture invalid  \n",
    closing_text: "Fixture closing",
    variables: { rate: "2.00 X", balance: "" },
    nodes: {
      entry: {
        title: "Fixture entry  \n{rate}",
        end_of_session: false,
        choices: [
          { input: "1", label: "Fixture enabled  ", target: "done", enabled: true },
          { input: "9", label: "Fixture unverified", target: null, enabled: false },
        ],
      },
      done: { title: "Fixture terminal", end_of_session: true, choices: [] },
    },
  };
}
export function integrationFixture(): MenuConfig {
  return {
    ...fixtureMenu(),
    connectors: { fixture_app: { base_url: "https://fixture.example.test", auth_secret: "CONNECTOR_TEST_TOKEN", timeout_seconds: 5 } },
    actions: {
      fetch_balance: { connector: "fixture_app", method: "GET", path: "/fixture", body: { session: "{session_id}" }, result_variables: { balance: "/data/balance" }, on_error_target: "done", idempotent: false },
    },
    on_session_end: ["fetch_balance"],
  };
}

export function returnFixture(): MenuConfig {
  const menu = fixtureMenu();
  menu.automatic_return = true;
  menu.return_label = "Retour";
  menu.nodes.entry.choices[0].target = "left";
  menu.nodes.entry.choices.push({ input: "2", label: "Right", target: "right", enabled: true });
  menu.nodes.left = { title: "Left", end_of_session: false, choices: [
    { input: "1", label: "Shared", target: "shared", enabled: true },
    { input: "2", label: "Stay", target: "left", enabled: true },
  ] };
  menu.nodes.right = { title: "Right", end_of_session: false, choices: [
    { input: "1", label: "Shared", target: "shared", enabled: true },
  ] };
  menu.nodes.shared = { title: "Shared {rate}", end_of_session: false, choices: [
    { input: "1", label: "Deep", target: "deep", enabled: true },
  ] };
  menu.nodes.deep = { title: "Deep", end_of_session: false, choices: [
    { input: "1", label: "Finish", target: "done", enabled: true },
  ] };
  return menu;
}
