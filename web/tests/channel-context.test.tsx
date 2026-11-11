import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { canonicalJson, type ExperienceDocument } from "@servinexa/contracts";
import {
  contextCapability,
  contextExperience,
} from "../../tests/fixtures/channel-context";
import { apiInputReadiness } from "../lib/api-input-readiness";
import NodeOptions from "../components/node-options";
import { render } from "./render";

const document: ExperienceDocument = {
  definition: canonicalJson(contextExperience),
  capabilities: canonicalJson([contextCapability]),
  canvas: { positions: {}, names: {} },
};

it("recognizes server context as available API input without collecting shadow variables", () => {
  expect(apiInputReadiness(document)).toEqual([
    expect.objectContaining({ variable: "context.channel", ready: true }),
    expect.objectContaining({ variable: "context.user_id", ready: true }),
    expect.objectContaining({
      variable: "context.conversation_id",
      ready: true,
    }),
  ]);
});

it("offers read-only context for API inputs, never for output destinations", () => {
  render(
    <NodeOptions
      definition={contextExperience}
      node={contextExperience.nodes.call!}
      nodeId="call"
      capabilities={document.capabilities}
      onValidity={() => {}}
      onChange={() => {}}
    />,
  );
  expect(screen.getByLabelText("API input user")).toHaveValue(
    "context.user_id",
  );
  expect(
    within(screen.getByLabelText("API input channel")).getByRole("option", {
      name: /context\.channel/,
    }),
  ).toBeInTheDocument();
  expect(
    within(screen.getByLabelText("API output reference")).queryByRole(
      "option",
      { name: /context\./ },
    ),
  ).not.toBeInTheDocument();
});
