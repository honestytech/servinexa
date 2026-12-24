import { describe, expect, it } from "vitest";
import {
  parseExperience,
  parseJson,
  type ExecutionState,
} from "@servinexa/contracts";
import { TransitionEngine, type TransitionOutcome } from "@servinexa/runtime";
import { commerceStarterTemplates, customerExperienceTemplates } from "../../apps/api/src/application/experience-templates.js";
import { normalizeExperienceDocument } from "../../apps/api/src/application/experience-document.js";
import { validateChannelPresentation } from "../../apps/api/src/application/channels.js";
import { GoogleControlIdentity } from "../../apps/api/src/infrastructure/google-identity.js";

function state(outcome: TransitionOutcome): ExecutionState {
  if (outcome.status === "error") throw new Error(outcome.error.message);
  return outcome.state;
}

describe("customer-owned experience starters", () => {
  const templates = customerExperienceTemplates();
  it("allows public dotted capability identifiers while keeping compact tokens out of published content", () => {
    const header = Buffer.from(JSON.stringify({alg: "RS256"})).toString("base64url");
    const payload = Buffer.from(JSON.stringify({sub: "synthetic"})).toString("base64url");
    const credential = `${header}.${payload}.synthetic-signature`;
    const classify = (value: string) => GoogleControlIdentity.prototype.isCredential(value);
    const emptyAlgorithm = Buffer.from(JSON.stringify({alg: ""})).toString("base64url");
    for (const value of ["rent.tenant.enroll", "rent.tenant.leases", "1.2.3",
      "e30.rent.list.call.read", `${emptyAlgorithm}.rent.list.call.read`]) {
      expect(classify(value)).toBe(false);
      const definition = parseExperience(parseJson(templates[0]!.definition));
      definition.name = value;
      expect(() => normalizeExperienceDocument({
        ...templates[0]!, definition: JSON.stringify(definition),
      }, new Uint8Array(32), classify)).not.toThrow();
    }
    const sendgrid = `SG.${"a".repeat(22)}.${"b".repeat(43)}`;
    const discord = `${Buffer.from("123456789012345678").toString("base64url")}.abcdef.${"a".repeat(27)}`;
    for (const value of [credential, `${header}..synthetic-signature`, `svx_session_${"a".repeat(43)}`,
      sendgrid, discord, `public.value.${"a".repeat(32)}`]) {
      expect(classify(value)).toBe(true);
      const definition = parseExperience(parseJson(templates[0]!.definition));
      definition.name = value;
      expect(() => normalizeExperienceDocument({
        ...templates[0]!, definition: JSON.stringify(definition),
      }, new Uint8Array(32), classify)).toThrow("SECRET_PAYLOAD");
    }
  });
  it.each(templates.map((template) => [template.name, template] as const))(
    "validates %s as a publishable capability-free document with readable step names",
    (_name, template) => {
      expect(() =>
        normalizeExperienceDocument(template, new Uint8Array(32), (value) =>
          GoogleControlIdentity.prototype.isCredential(value),
        ),
      ).not.toThrow();
      expect(() => validateChannelPresentation(template)).not.toThrow();
      const definition = parseExperience(parseJson(template.definition));
      expect(
        Object.keys(definition.nodes).every(
          (id) =>
            typeof template.canvas.names[id] === "string" &&
            template.canvas.names[id] !== id,
        ),
      ).toBe(true);
      expect(JSON.parse(template.capabilities)).toEqual([]);
      expect(
        Object.values(definition.nodes).some((node) => node.type === "action"),
      ).toBe(false);
    },
  );
  it.each(["en", "fr"])(
    "runs every %s starter without fabricating a live effect",
    (locale) => {
      for (const kind of [
        "job-alerts",
        "support",
        "appointments",
        "order-status",
      ]) {
        const template = templates.find(
          (item) =>
            parseExperience(parseJson(item.definition)).id ===
            `starter-${kind}-${locale}`,
        )!;
        const definition = parseExperience(parseJson(template.definition));
        const engine = new TransitionEngine(definition);
        let outcome = engine.initialize({
          execution_id: `starter-${kind}-${locale}`,
        });
        const choices =
          kind === "job-alerts"
            ? ["2", "1", "2", "2", "1"]
            : kind === "appointments"
              ? ["1"]
              : ["1"];
        for (const choice_id of choices)
          outcome = engine.advance(state(outcome), {
            type: "selection",
            choice_id,
          });
        if (
          kind === "support" ||
          kind === "order-status" ||
          kind === "appointments"
        )
          outcome = engine.advance(state(outcome), {
            type: "value",
            value:
              kind === "appointments" ? "2027-01-20" : "SYNTHETIC-REFERENCE",
          });
        if (kind === "appointments")
          for (const choice_id of ["2", "1"])
            outcome = engine.advance(state(outcome), {
              type: "selection",
              choice_id,
            });
        if (kind === "support")
          outcome = engine.advance(state(outcome), {
            type: "selection",
            choice_id: "1",
          });
        expect(outcome.status).toBe("completed");
        if (outcome.status !== "completed")
          throw new Error("Starter did not complete");
        if (kind === "job-alerts") {
          expect(outcome.state.values.currency).toBe("USD");
          expect(outcome.state.values.amount).toBe(
            outcome.state.values.usd_weekly_price,
          );
          expect(outcome.interaction.node_id).toBe("result");
          expect(outcome.interaction.message).toMatch(
            /No subscription|Aucune souscription/,
          );
        }
        if (kind === "order-status") {
          expect(outcome.interaction.node_id).toBe("unavailable");
          expect(outcome.interaction.message).not.toContain(
            "SYNTHETIC-REFERENCE",
          );
        }
      }
    },
  );
  it("creates independent documents and currency-specific prices instead of sharing customer edits", () => {
    const first = customerExperienceTemplates();
    first[0]!.canvas.names.start = "Customer edit";
    expect(customerExperienceTemplates()[0]!.canvas.names.start).not.toBe(
      "Customer edit",
    );
    const definition = parseExperience(parseJson(first[0]!.definition));
    definition.variables!.usd_weekly_price!.default = "TEST-USD";
    definition.variables!.cdf_weekly_price!.default = "TEST-CDF";
    const engine = new TransitionEngine(definition);
    for (const currency of ["1", "2"]) {
      let outcome = engine.initialize({ execution_id: "currency-" + currency });
      for (const choice_id of [currency, "1", "1", "2"])
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id,
        });
      expect(state(outcome).values.amount).toBe(
        currency === "1" ? "TEST-CDF" : "TEST-USD",
      );
    }
  });
  it.each(["en", "fr"])(
    "runs %s yearly activation and a separate no-payment deactivation journey",
    (locale) => {
      const template = templates.find(
        (item) =>
          parseExperience(parseJson(item.definition)).id ===
          `starter-subscriptions-${locale}`,
      )!;
      const definition = parseExperience(parseJson(template.definition));
      definition.variables!.offer_2_name!.default = "Customer service";
      definition.variables!.cdf_annual_price!.default = "TEST-CDF-YEAR";
      definition.variables!.usd_annual_price!.default = "TEST-USD-YEAR";
      const engine = new TransitionEngine(definition);
      for (const currency of ["1", "2"]) {
        let outcome = engine.initialize({
          execution_id: "subscription-" + currency,
        });
        for (const choice_id of [currency, "1", "2", "4", "1", "1"])
          outcome = engine.advance(state(outcome), {
            type: "selection",
            choice_id,
          });
        expect(outcome.status).toBe("completed");
        expect(state(outcome).current_node).toBe("activation_result");
        expect(state(outcome).values.offer).toBe("Customer service");
        expect(state(outcome).values.amount).toBe(
          currency === "1" ? "TEST-CDF-YEAR" : "TEST-USD-YEAR",
        );
        let deactivate = engine.initialize({
          execution_id: "deactivate-" + currency,
        });
        for (const choice_id of [currency, "2", "2", "1"])
          deactivate = engine.advance(state(deactivate), {
            type: "selection",
            choice_id,
          });
        expect(deactivate.status).toBe("completed");
        expect(state(deactivate).current_node).toBe("deactivation_result");
        expect(state(deactivate).values.offer).toBe("Customer service");
        expect(state(deactivate).values.amount).toBe("");
        expect(state(deactivate).values.payment_method).toBe("");
      }
    },
  );
  it.each(["en", "fr"])(
    "keeps the %s subscription list, review and edited item names in sync",
    (locale) => {
      const template = templates.find(
        (item) =>
          JSON.parse(item.definition).id === `starter-subscriptions-${locale}`,
      )!;
      const definition = parseExperience(parseJson(template.definition));
      definition.variables!.offer_1_name!.default = "Internet bundle";
      definition.variables!.offer_2_name!.default = "Voice service";
      const engine = new TransitionEngine(definition);
      let outcome = engine.initialize({ execution_id: "edited-catalogue" });
      for (const choice_id of ["2", "1"])
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id,
        });
      if (
        outcome.status !== "waiting" ||
        outcome.interaction.type !== "menu"
      )
        throw new Error("Expected editable item list");
      expect(
        outcome.interaction.choices.slice(0, 2).map((choice) => choice.label),
      ).toEqual(["Internet bundle", "Voice service"]);
      for (const choice_id of ["1", "2", "1"])
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id,
        });
      if (outcome.status !== "waiting") throw new Error("Expected review");
      expect(outcome.interaction.message).toContain("Internet bundle");
      for (const choice_id of ["2", "2", "3", "2"])
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id,
        });
      if (outcome.status !== "waiting")
        throw new Error("Expected edited review");
      expect(outcome.interaction.message).toContain("Voice service");
      expect(outcome.interaction.message).not.toContain("Internet bundle");
      outcome = engine.advance(state(outcome), {
        type: "selection",
        choice_id: "9",
      });
      expect(outcome.status).toBe("completed");
      expect(state(outcome).current_node).toBe("goodbye");
    },
  );
  it.each(["en", "fr"])(
    "lets the %s customer change the preferred date before confirming",
    (locale) => {
      const template = templates.find(
        (item) =>
          JSON.parse(item.definition).id === `starter-appointments-${locale}`,
      )!;
      const engine = new TransitionEngine(
        parseExperience(parseJson(template.definition)),
      );
      let outcome = engine.initialize({ execution_id: "appointment-edit" });
      outcome = engine.advance(state(outcome), {
        type: "selection",
        choice_id: "1",
      });
      for (const date of ["2027-01-20", "2027-01-21"]) {
        outcome = engine.advance(state(outcome), {
          type: "value",
          value: date,
        });
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id: "2",
        });
        if (outcome.status !== "waiting")
          throw new Error("Expected review");
        expect(outcome.interaction.message).toContain(date);
        outcome = engine.advance(state(outcome), {
          type: "selection",
          choice_id: date === "2027-01-20" ? "2" : "1",
        });
      }
      expect(outcome.status).toBe("completed");
      expect(state(outcome).values.date).toBe("2027-01-21");
      expect(state(outcome).current_node).toBe("result");
    },
  );
  it.each(["delivered", "not_found"])(
    "routes a mapped order result to %s without exposing the private reference",
    (status) => {
      const template = templates.find(
        (item) => JSON.parse(item.definition).id === "starter-order-status-en",
      )!;
      const definition = parseExperience(parseJson(template.definition));
      definition.variables!.order_status!.default = status;
      const engine = new TransitionEngine(definition);
      let outcome = engine.initialize({ execution_id: "order-result" });
      outcome = engine.advance(state(outcome), {
        type: "selection",
        choice_id: "1",
      });
      outcome = engine.advance(state(outcome), {
        type: "value",
        value: "PRIVATE-ORDER",
      });
      expect(outcome.status).toBe("completed");
      expect(state(outcome).current_node).toBe(status);
      if (outcome.status === "completed")
        expect(outcome.interaction.message).not.toContain("PRIVATE-ORDER");
    },
  );
  it.each(["en", "fr"])(
    "does not invent a %s bill and completes the configured payment-preview branches without an effect",
    (locale) => {
      const template = templates.find(
        (item) =>
          parseExperience(parseJson(item.definition)).id ===
          `starter-bill-payment-${locale}`,
      )!;
      const definition = parseExperience(parseJson(template.definition));
      for (const configured of [false, true]) {
        definition.variables!.bill_status!.default = configured
          ? "found"
          : "not_connected";
        const engine = new TransitionEngine(definition);
        let outcome = engine.initialize({ execution_id: "bill-" + configured });
        for (const choice_id of ["2", "1"])
          outcome = engine.advance(state(outcome), {
            type: "selection",
            choice_id,
          });
        outcome = engine.advance(state(outcome), {
          type: "value",
          value: "SYNTHETIC-BILL",
        });
        if (configured)
          for (const choice_id of ["2", "1"])
            outcome = engine.advance(state(outcome), {
              type: "selection",
              choice_id,
            });
        expect(outcome.status).toBe("completed");
        expect(state(outcome).current_node).toBe(
          configured ? "payment_result" : "unavailable",
        );
        if (outcome.status === "completed")
          expect(outcome.interaction.message).not.toContain("SYNTHETIC-BILL");
      }
    },
  );
  it("appends guided starters without moving existing template indexes", () => {
    const names = templates.map((item) => item.name);
    expect(names.slice(-2)).toEqual(["WhatsApp shop (EN)", "Boutique WhatsApp (FR)"]);
    expect(names.slice(0, -2).some((name) => /WhatsApp shop|Boutique WhatsApp/.test(name))).toBe(false);
    expect(templates.slice(0, -2).every((item) => item.guide === undefined)).toBe(true);
  });
  it.each(["en", "fr"] as const)(
    "runs the %s WhatsApp shop starter as a capability-free draft that promises no seller or payment outcome",
    (locale) => {
      const template = commerceStarterTemplates().find(
        (item) => parseExperience(parseJson(item.definition)).id === `starter-whatsapp-shop-${locale}`,
      )!;
      expect(template.guide).toEqual({ kind: "whatsapp_commerce", choices: ["business_name", "contact_details"] });
      const definition = parseExperience(parseJson(template.definition));
      expect(definition.capability_refs).toEqual({});
      expect(Object.values(definition.nodes).every((node) => node.type === "menu" || node.type === "end")).toBe(true);
      const all = Object.values(definition.messages).join(" ");
      expect(all).not.toMatch(/\b(paid|accepted|confirmed order|reserved)\b|payé|acceptée|réservé /i);
      definition.variables!.business_name!.default = "Synthetic Shop";
      definition.variables!.contact_details!.default = "Synthetic contact line";
      const engine = new TransitionEngine(definition);
      let outcome = engine.initialize({ execution_id: "shop-" + locale });
      expect(outcome.status === "error" ? "" : outcome.interaction.message).toContain("Synthetic Shop");
      outcome = engine.advance(state(outcome), { type: "selection", choice_id: "2" });
      const ordering = outcome.status === "error" ? "" : outcome.interaction.message;
      expect(ordering).toContain("Synthetic Shop");
      expect(ordering).toMatch(locale === "en"
        ? /does not confirm the order, reserve stock or take payment/
        : /ne confirme pas la commande, ne réserve pas de stock et n'effectue aucun paiement/);
      outcome = engine.advance(state(outcome), { type: "selection", choice_id: "1" });
      expect(outcome.status === "error" ? "" : outcome.interaction.message).toContain("Synthetic contact line");
      outcome = engine.advance(state(outcome), { type: "selection", choice_id: "9" });
      expect(outcome.status).toBe("completed");
    },
  );
});
