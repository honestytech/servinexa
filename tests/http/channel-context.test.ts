import { expect, it } from "vitest";
import {
  cloneJson,
  parseChannelContext,
  parseExperience,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import {
  contextCapability,
  contextExperience,
  fixtureChannelContext,
} from "../fixtures/channel-context.js";

const engine = () =>
  new TransitionEngine(contextExperience, {
    capabilities: [contextCapability],
    result_key: new Uint8Array(32).fill(1),
  });

it("keeps context separate from collected variables and resolves all three API input sources", () => {
  const context = cloneJson(fixtureChannelContext);
  const runtime = engine();
  const initial = runtime.initialize({ execution_id: "execution.1", context });
  context.user_id = "changed";
  expect(initial.state?.context).toEqual(fixtureChannelContext);
  expect(initial.state?.values).toEqual({});
  const pending = runtime.advance(initial.state, {
    type: "selection",
    choice_id: "1",
  });
  expect(pending.state?.pending?.request.inputs).toEqual({
    channel: "ussd",
    user: fixtureChannelContext.user_id,
    conversation: "conversation.1",
  });
  expect(runtime.resume(pending.state).state?.context).toEqual(
    fixtureChannelContext,
  );
});

it("does not fabricate missing trusted context for an action", () => {
  const runtime = engine(),
    initial = runtime.initialize({ execution_id: "execution.2" });
  expect(
    runtime.advance(initial.state, { type: "selection", choice_id: "1" })
      .status,
  ).toBe("error");
});

it.each(["context.channel", "context.user_id", "context.conversation_id"])(
  "rejects shadowing or assigning read-only %s",
  (name) => {
    const definition = cloneJson(contextExperience);
    definition.variables[name] = {
      type: "string",
      sensitivity: "internal",
      persistence: "conversation",
    };
    expect(() => parseExperience(definition)).toThrow();
    delete definition.variables[name];
    const action = definition.nodes.call;
    if (action?.type !== "action") throw new Error("Missing action");
    action.outputs.reference = name;
    expect(() => parseExperience(definition)).toThrow();
    definition.nodes.call = {
      type: "collect",
      message: "call",
      variable: name,
      next: "end",
    };
    expect(() => parseExperience(definition)).toThrow();
  },
);

it("rejects malformed or caller-expanded context", () => {
  for (const context of [
    { ...fixtureChannelContext, channel: "untrusted" },
    { ...fixtureChannelContext, user_id: "" },
    { ...fixtureChannelContext, conversation_id: "" },
    { ...fixtureChannelContext, arbitrary: "spoofed" },
  ])
    expect(() => parseChannelContext(context)).toThrow();
});
