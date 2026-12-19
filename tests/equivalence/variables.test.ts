import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  cloneJson,
  parseExperience,
  parseJson,
  type ExecutionState,
  type ExperienceDefinition,
  type JsonObject,
} from "@servinexa/contracts";
import { TransitionEngine, type TransitionOutcome } from "@servinexa/runtime";

const definition = () =>
  parseExperience(
    (
      parseJson(
        readFileSync("demos/job-alert-shared.mock.json", "utf8"),
      ) as JsonObject
    ).experience,
  );
function state(outcome: TransitionOutcome): ExecutionState {
  if (outcome.status === "error") throw new Error(canonicalJson(outcome.error));
  return outcome.state;
}
function menu(outcome: TransitionOutcome) {
  if (outcome.status === "error" || outcome.interaction.type !== "menu")
    throw new Error("Expected menu");
  return outcome.interaction;
}
function select(
  engine: TransitionEngine,
  outcome: TransitionOutcome,
  choice_id: string,
) {
  return engine.advance(state(outcome), { type: "selection", choice_id });
}
function validity(
  engine: TransitionEngine,
  execution: string,
  currency: string,
) {
  let outcome = engine.initialize({ execution_id: execution });
  for (const choice of [currency, "1", "1"])
    outcome = select(engine, outcome, choice);
  return outcome;
}

describe("generic shared menu variables", () => {
  it("reuses a menu with typed plan, quantity and priority values without any currency", () => {
    const source = parseExperience({
      schema_version: "1.2",
      id: "generic-menu",
      name: "Generic menus",
      default_locale: "en",
      entry: "start",
      variables: {
        plan: {
          type: "string",
          max_length: 32,
          default: "Standard",
          sensitivity: "public",
          persistence: "conversation",
        },
        quantity: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          default: 1,
          sensitivity: "public",
          persistence: "conversation",
        },
        priority: {
          type: "boolean",
          default: false,
          sensitivity: "public",
          persistence: "conversation",
        },
      },
      messages: {
        start: "Choose a plan",
        shared: "{plan}: {quantity}, priority {priority}",
        done: "Thank you",
      },
      nodes: {
        start: {
          type: "menu",
          message: "start",
          choices: [
            {
              id: "team",
              label: "Team",
              target: "shared",
              assign: { plan: "Team", quantity: 3, priority: true },
            },
            {
              id: "personal",
              label: "Personal",
              target: "shared",
              assign: { plan: "Personal", quantity: 1, priority: false },
            },
          ],
        },
        shared: {
          type: "menu",
          message: "shared",
          choices: [
            {
              id: "finish",
              label: "Finish {plan}",
              target: "done",
              when: { variable: "priority", equals: true },
            },
            {
              id: "normal",
              label: "Continue {plan}",
              target: "done",
              when: { variable: "priority", equals: false },
            },
          ],
        },
        done: { type: "end", message: "done" },
      },
    });
    const engine = new TransitionEngine(source);
    const team = select(
      engine,
      engine.initialize({ execution_id: "team" }),
      "team",
    );
    const personal = select(
      engine,
      engine.initialize({ execution_id: "personal" }),
      "personal",
    );
    expect(menu(team).message).toBe("Team: 3, priority true");
    expect(menu(personal).message).toBe("Personal: 1, priority false");
    expect(menu(team).choices[0]).toMatchObject({
      id: "finish",
      label: "Finish Team",
    });
    expect(menu(personal).choices[0]).toMatchObject({
      id: "normal",
      label: "Continue Personal",
    });
    expect(Object.keys(state(team).values)).not.toContain("currency");
    expect(source.variables.plan!.default).toBe("Standard");
  });
});

describe("JobAlert shared-menu example", () => {
  it("uses the same nodes with independent currency and all subscription periods", () => {
    const source = definition(),
      engine = new TransitionEngine(source);
    expect(Object.keys(source.nodes)).toEqual([
      "currency",
      "welcome",
      "domain",
      "validity",
      "payment",
      "goodbye",
    ]);
    expect(source.navigation).toEqual({
      history_return: true,
      main_menu_return: true,
      goodbye_enabled: true,
      goodbye_target: "goodbye",
    });
    const cdf = validity(engine, "cdf-session", "1"),
      usd = validity(engine, "usd-session", "2");
    expect(state(cdf)).toMatchObject({
      current_node: "validity",
      values: { currency: "CDF" },
    });
    expect(state(usd)).toMatchObject({
      current_node: "validity",
      values: { currency: "USD" },
    });
    expect(menu(cdf).choices.slice(0, 3)).toEqual([
      { id: "1", label: "Journalier (1000 CDF)", enabled: true },
      { id: "2", label: "Hebdomadaire (5120 CDF)", enabled: true },
      { id: "3", label: "Mensuel (15360 CDF)", enabled: true },
    ]);
    expect(menu(usd).choices.slice(0, 3)).toEqual([
      { id: "1", label: "Journalier (Tarif à configurer USD)", enabled: true },
      { id: "2", label: "Hebdomadaire (2.0 USD)", enabled: true },
      { id: "3", label: "Mensuel (6.0 USD)", enabled: true },
    ]);
    expect(select(engine, usd, "1")).toMatchObject({
      status: "completed",
      state: {
        values: {
          currency: "USD",
          amount: "Tarif à configurer",
          period: "Journalier",
        },
      },
    });
    const paid = select(engine, cdf, "1");
    expect(paid).toMatchObject({
      status: "completed",
      interaction: {
        type: "end",
        message: expect.stringContaining("1000 CDF"),
      },
    });
    expect(state(paid).values).toMatchObject({
      period: "Journalier",
      domain: "FIN et MKTG",
    });
    expect(state(usd).values.currency).toBe("USD");
  });
  it("returns through visited screens and resets history at 00 without adding nodes", () => {
    const engine = new TransitionEngine(definition()),
      start = engine.initialize({ execution_id: "navigation" });
    expect(menu(start).choices.map((item) => item.id)).toEqual([
      "1",
      "2",
      "99",
    ]);
    const selected = validity(engine, "navigation", "1");
    expect(state(selected).history).toEqual(["currency", "welcome", "domain"]);
    expect(
      menu(selected)
        .choices.slice(-3)
        .map((item) => item.id),
    ).toEqual(["0", "00", "99"]);
    const back = select(engine, selected, "0");
    expect(state(back)).toMatchObject({
      current_node: "domain",
      history: ["currency", "welcome"],
    });
    const main = select(engine, back, "00");
    expect(state(main)).toMatchObject({
      current_node: "currency",
      history: [],
    });
    const changed = select(engine, main, "2");
    expect(state(changed).values).toMatchObject({
      currency: "USD",
      domain: "",
      period: "",
      amount: "",
    });
    expect(menu(changed).message).toContain("(USD)");
    expect(state(selected).values.currency).toBe("CDF");
  });
  it("makes both navigation controls independently optional", () => {
    const source = definition();
    source.navigation = {
      ...source.navigation,
      history_return: false,
      main_menu_return: false,
      goodbye_enabled: false,
    };
    const engine = new TransitionEngine(source),
      outcome = validity(engine, "no-navigation", "1");
    expect(menu(outcome).choices.map((item) => item.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
    for (const id of ["0", "00", "99"])
      expect(select(engine, outcome, id).status).toBe("error");
  });
  it("carries currency, domain, period and copied price through all 30 linear combinations", () => {
    const source = definition(),
      engine = new TransitionEngine(source);
    const domains = [
      "FIN et MKTG",
      "TECH et IT",
      "SANTE",
      "DROIT et RH",
      "ADMIN et EDUC",
    ];
    for (const [currencyIndex, currency] of ["CDF", "USD"].entries())
      for (const [domainIndex, domain] of domains.entries())
        for (const [periodIndex, period] of [
          "Journalier",
          "Hebdomadaire",
          "Mensuel",
        ].entries()) {
          let outcome = engine.initialize({
            execution_id: `combination-${currencyIndex}-${domainIndex}-${periodIndex}`,
          });
          for (const input of [
            String(currencyIndex + 1),
            "1",
            String(domainIndex + 1),
            String(periodIndex + 1),
          ])
            outcome = select(engine, outcome, input);
          const amount = (
            currency === "CDF"
              ? ["1000", "5120", "15360"]
              : ["Tarif à configurer", "2.0", "6.0"]
          )[periodIndex];
          expect(outcome).toMatchObject({
            status: "completed",
            state: {
              current_node: "payment",
              values: { currency, domain, period, amount },
            },
          });
          expect(state(outcome).history).toEqual([
            "currency",
            "welcome",
            "domain",
            "validity",
          ]);
        }
  });
  it("omits entry return shortcuts while preserving Goodbye and later-step navigation", () => {
    const source = definition(),
      engine = new TransitionEngine(source);
    let outcome = engine.initialize({ execution_id: "all-navigation" });
    for (const choice of ["0", "00"])
      expect(select(engine, outcome, choice)).toMatchObject({
        status: "error",
        state: state(outcome),
      });
    for (const next of ["1", "1", "1", "1"]) {
      const entry = state(outcome).current_node === source.entry;
      expect(
        menu(outcome)
          .choices.filter((choice) => ["0", "00", "99"].includes(choice.id))
          .map((choice) => choice.id),
      ).toEqual(entry ? ["99"] : ["0", "00", "99"]);
      expect(select(engine, outcome, "99")).toMatchObject({
        status: "completed",
        state: { current_node: "goodbye" },
      });
      if (!entry) {
        const returned = select(engine, outcome, "00");
        expect(returned).toMatchObject({
          state: { current_node: "currency", history: [] },
        });
        expect(menu(returned).choices.map((choice) => choice.id)).toEqual([
          "1",
          "2",
          "99",
        ]);
      }
      outcome = select(engine, outcome, next);
    }
    const welcome = source.nodes.welcome!;
    if (welcome.type !== "menu") throw new Error("Expected menu");
    welcome.navigation = {
      history_return: false,
      main_menu_return: false,
      goodbye: false,
    };
    const customized = new TransitionEngine(source);
    const entered = select(
      customized,
      customized.initialize({ execution_id: "custom-navigation" }),
      "1",
    );
    expect(menu(entered).choices.map((choice) => choice.id)).toEqual([
      "1",
      "2",
    ]);
    expect(
      menu(select(customized, entered, "1"))
        .choices.slice(-3)
        .map((choice) => choice.id),
    ).toEqual(["0", "00", "99"]);
  });
  it("rolls back copied assignments when the target bounds reject the source value", () => {
    const source = definition();
    const amount = source.variables.amount!;
    if (amount.type !== "string") throw new Error("Expected scalar amount");
    amount.max_length = 2;
    const engine = new TransitionEngine(source),
      outcome = validity(engine, "bounded-copy", "1");
    expect(select(engine, outcome, "1")).toMatchObject({
      status: "error",
      state: state(outcome),
      error: { code: "invalid_value" },
    });
    expect(state(outcome).values.amount).toBe("");
  });
  it("handles numeric collection navigation before validating a scalar", () => {
    const source = parseExperience(
      parseJson(
        readFileSync("demos/service-selection.experience.json", "utf8"),
      ),
    );
    source.schema_version = "1.2";
    source.navigation = { history_return: true, main_menu_return: true };
    const engine = new TransitionEngine(source);
    const collect = select(
      engine,
      engine.initialize({ execution_id: "collect-navigation" }),
      "group",
    );
    expect(collect).toMatchObject({
      interaction: {
        type: "collect",
        message: expect.stringContaining("00. Main menu"),
      },
    });
    const main = engine.advance(state(collect), { type: "value", value: "00" });
    expect(state(main).current_node).toBe(source.entry);
    const back = engine.advance(state(collect), { type: "value", value: 0 });
    expect(state(back).current_node).toBe(source.entry);
    expect(state(collect).values.units).toBe(1);
    expect(state(main).values.units).toBe(1);
  });
  it("does not apply assignments if rendering the destination would exceed its bounds", () => {
    const source = definition();
    const currencyVariable = source.variables.currency!;
    if (currencyVariable.type !== "string")
      throw new Error("Expected scalar currency");
    currencyVariable.max_length = 4096;
    const currency = source.nodes.currency!;
    if (currency.type !== "menu") throw new Error("Expected menu");
    currency.choices[0]!.assign = { currency: "x".repeat(4096) };
    const engine = new TransitionEngine(source),
      start = engine.initialize({ execution_id: "atomic" });
    expect(select(engine, start, "1")).toMatchObject({
      status: "error",
      state: state(start),
      error: { code: "missing_variable" },
    });
    expect(state(start).values.currency).toBe("CDF");
  });
  it("performs only one literal substitution pass", () => {
    const source = definition();
    const currency = source.nodes.currency!;
    if (currency.type !== "menu") throw new Error("Expected menu");
    currency.choices[0]!.assign = { currency: "{amount}" };
    const engine = new TransitionEngine(source);
    expect(
      menu(select(engine, engine.initialize({ execution_id: "literal" }), "1"))
        .message,
    ).toContain("{amount}");
  });
  it("rejects foreign history entries", () => {
    const engine = new TransitionEngine(definition()),
      outcome = validity(engine, "history", "1");
    const altered = cloneJson(state(outcome));
    altered.history = ["payment"];
    expect(engine.resume(altered)).toMatchObject({
      status: "error",
      error: { code: "invalid_state" },
    });
  });
});

describe("versioned shared-variable contracts", () => {
  const invalid: [string, (source: ExperienceDefinition) => void][] = [
    [
      "undeclared placeholder",
      (source) => {
        source.messages.welcome = "{missing}";
      },
    ],
    [
      "private placeholder",
      (source) => {
        source.variables.currency!.sensitivity = "sensitive";
      },
    ],
    [
      "wrong assignment type",
      (source) => {
        if (source.nodes.currency!.type === "menu")
          source.nodes.currency!.choices[0]!.assign = { currency: true };
      },
    ],
    [
      "ambiguous duplicate choice",
      (source) => {
        if (source.nodes.validity!.type === "menu")
          source.nodes.validity!.choices.push(
            cloneJson(source.nodes.validity!.choices[0]!),
          );
      },
    ],
    [
      "undeclared variable copy",
      (source) => {
        if (source.nodes.validity!.type === "menu")
          source.nodes.validity!.choices[0]!.assign_from = {
            amount: "missing",
          };
      },
    ],
    [
      "sensitive variable copied to public",
      (source) => {
        source.variables.secret = {
          type: "string",
          max_length: 32,
          sensitivity: "sensitive",
          persistence: "conversation",
        };
        if (source.nodes.validity!.type === "menu")
          source.nodes.validity!.choices[0]!.assign_from = { amount: "secret" };
      },
    ],
    [
      "undeclared condition",
      (source) => {
        if (source.nodes.validity!.type === "menu")
          source.nodes.validity!.choices[0]!.when = {
            variable: "missing",
            equals: "CDF",
          };
      },
    ],
    [
      "extensions on schema 1.1",
      (source) => {
        source.schema_version = "1.1";
        source.navigation = { history_return: false };
      },
    ],
  ];
  for (const [name, change] of invalid)
    it(`rejects ${name}`, () => {
      const source = definition();
      change(source);
      expect(() => parseExperience(source)).toThrow();
    });
});
