import { describe, expect, it } from "vitest";
import {
  parseExperience,
  parseJson,
  type ExecutionState,
} from "@servinexa/contracts";
import { TransitionEngine, type TransitionOutcome } from "@servinexa/runtime";
import { customerExperienceTemplates } from "../../apps/api/src/application/experience-templates.js";
import { normalizeExperienceDocument } from "../../apps/api/src/application/experience-document.js";
import { validateChannelPresentation } from "../../apps/api/src/application/channels.js";
import { GoogleControlIdentity } from "../../apps/api/src/infrastructure/google-identity.js";

function state(outcome: TransitionOutcome): ExecutionState {
  if (outcome.status === "error") throw new Error(outcome.error.message);
  return outcome.state;
}

describe("customer-owned experience starters", () => {
  const templates = customerExperienceTemplates();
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
            ? ["2", "1", "2", "2"]
            : kind === "appointments"
              ? ["1", "2"]
              : ["1"];
        for (const choice_id of choices)
          outcome = engine.advance(state(outcome), {
            type: "selection",
            choice_id,
          });
        if (kind === "support" || kind === "order-status")
          outcome = engine.advance(state(outcome), {
            type: "value",
            value: "SYNTHETIC-REFERENCE",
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
          expect(outcome.interaction.message).toMatch(/Configure|Configurez/);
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
});
