import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  importLegacyMenu,
  parseExperience,
  parseJson,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { renderUssd } from "../../apps/api/src/application/ussd.js";

const source = {
  name: "Configured menu",
  start: "root",
  variables: { price: "1000" },
  automatic_return: true,
  return_label: "Retour",
  nodes: {
    root: {
      title: "Choose",
      choices: [
        { input: "1", label: "Continue", target: "child" },
        { input: "2", label: "Unavailable", target: null, enabled: false },
        { input: "3", label: "Exit", target: "done" },
      ],
    },
    child: {
      title: "Price {price}",
      choices: [{ input: "1", label: "Finish", target: "done" }],
    },
    done: { title: "Finished", end_of_session: true, choices: [] },
  },
};
function render(result: ReturnType<TransitionEngine["initialize"]>) {
  if (result.status === "error") throw new Error(result.error.code);
  return renderUssd(result.interaction!);
}
describe("explicit legacy menu conversion", () => {
  it("preserves choice keys, disabled routes, substitution and configured back navigation", () => {
    const document = importLegacyMenu(source, "imported");
    const definition = parseExperience(parseJson(document.definition));
    const engine = new TransitionEngine(definition);
    let result = engine.initialize({ execution_id: "fixture" });
    expect(render(result).USSD_BODY).toBe(
      "Choose\n\n1. Continue\n2. Unavailable\n3. Exit",
    );
    const disabled = engine.advance(result.state!, {
      type: "selection",
      choice_id: "2",
    });
    expect(disabled.status).toBe("error");
    expect(disabled.state!.current_node).toBe("root");
    result = engine.advance(result.state!, {
      type: "selection",
      choice_id: "1",
    });
    expect(render(result).USSD_BODY).toBe("Price 1000\n\n1. Finish\n0. Retour");
    result = engine.advance(result.state!, {
      type: "selection",
      choice_id: "0",
    });
    expect(result.state!.current_node).toBe("root");
    result = engine.advance(result.state!, {
      type: "selection",
      choice_id: "3",
    });
    expect(render(result).END_OF_SESSION).toBe("TRUE");
    expect(document.capabilities).toBe("[]");
  });
  it("refuses execution hooks, unsupported fields and ambiguous history instead of dropping them", () => {
    expect(() =>
      importLegacyMenu({ ...source, automatic_return: "true" }, "imported"),
    ).toThrow();
    expect(() =>
      importLegacyMenu(
        { ...source, invalid_choice_text: "Custom error" },
        "imported",
      ),
    ).toThrow();
    expect(() =>
      importLegacyMenu({ ...source, actions: { send: {} } }, "imported"),
    ).toThrow();
    expect(() =>
      importLegacyMenu(
        {
          ...source,
          nodes: {
            ...source.nodes,
            child: {
              ...source.nodes.child,
              collect: { secret: true },
            },
          },
        },
        "imported",
      ),
    ).toThrow();
    expect(() =>
      importLegacyMenu(
        {
          ...source,
          nodes: {
            ...source.nodes,
            root: {
              ...source.nodes.root,
              choices: [
                ...source.nodes.root.choices,
                { input: "4", label: "Other", target: "other" },
              ],
            },
            other: {
              title: "Other",
              choices: [{ input: "1", label: "Child", target: "child" }],
            },
          },
        },
        "imported",
      ),
    ).toThrow(/Ambiguous/);
  });
  it("executes both branches and back navigation of the actual imported 4308 configuration", () => {
    const document = JSON.parse(
      readFileSync("demos/job-alert-4308.studio.json", "utf8"),
    ) as { definition: string };
    const definition = parseExperience(parseJson(document.definition));
    for (const currency of ["1", "2"]) {
      const engine = new TransitionEngine(definition);
      let result = engine.initialize({ execution_id: "currency-" + currency });
      for (const choice_id of [currency, "1", "1", "0", "0", "0"]) {
        const node = definition.nodes[result.state!.current_node]!;
        if (node.type !== "menu") throw new Error("Expected a menu");
        const target = node.choices.find(
          (choice) => choice.id === choice_id,
        )!.target;
        result = engine.advance(result.state!, {
          type: "selection",
          choice_id,
        });
        expect(result.state!.current_node).toBe(target);
      }
      expect(result.state!.current_node).toBe("currency");
    }
  });
});
