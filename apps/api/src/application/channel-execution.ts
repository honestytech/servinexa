import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ControlIdentity,
  type StudioSimulation,
} from "@servinexa/contracts";
import { ExecutionRejected } from "./authorization.js";
import {
  ControlRejected,
  type StudioRuntime,
  type Workspace,
} from "./control-plane.js";
import type { ConversationView } from "./execution.js";

export interface PreparedChannelTurn {
  revision: number;
  event?: string;
  confirm_digest?: string;
}
export const decodeChannelView = (source: string) =>
  parseJson(source) as unknown as ConversationView;
export function exactMockResponses(workspace: Workspace, capabilities: string) {
  const raw = parseJson(capabilities);
  if (!Array.isArray(raw))
    throw new ControlRejected(422, "INVALID_CAPABILITIES");
  return Object.fromEntries(
    raw.map((item) => {
      const cap = parseCapability(item);
      const integration = workspace.integrations.find(
        (value) =>
          value.mode === "mock" && value.capability === canonicalJson(cap),
      );
      if (!integration)
        throw new ControlRejected(409, "CONFIGURE_EXACT_MOCK_CAPABILITY");
      return [cap.id + ":" + cap.contract_version, integration.response];
    }),
  );
}
export async function openChannelView(
  runtime: StudioRuntime,
  actor: ControlIdentity,
  simulation: StudioSimulation,
) {
  let view = decodeChannelView(
    (await runtime.run(actor, simulation, "create")).view,
  );
  if (view.invocation_status === "claimed")
    view = decodeChannelView(
      (await runtime.run(actor, simulation, "recover")).view,
    );
  return view;
}
export async function executeChannelTurn(
  runtime: StudioRuntime,
  actor: ControlIdentity,
  simulation: StudioSimulation,
  prepared: PreparedChannelTurn,
  turnId: string,
  beforeExecute?: (view: ConversationView) => Promise<boolean>,
) {
  let view = await openChannelView(runtime, actor, simulation);
  let invalid = false;
  try {
    if (prepared.event)
      view = decodeChannelView(
        (
          await runtime.run(actor, simulation, "input", {
            event: prepared.event,
            revision: prepared.revision,
            turn_id: turnId,
          })
        ).view,
      );
    if (
      prepared.confirm_digest &&
      view.outcome.state.expected_input === "confirmation"
    )
      view = decodeChannelView(
        (
          await runtime.run(actor, simulation, "confirm", {
            input_digest: prepared.confirm_digest,
          })
        ).view,
      );
  } catch (error) {
    if (
      !(error instanceof ExecutionRejected) ||
      ![
        "INVALID_CHOICE",
        "INVALID_VALUE",
        "INVALID_INPUT",
        "INPUT_NOT_EXPECTED",
      ].includes(error.message)
    )
      throw error;
    invalid = true;
    view = decodeChannelView(
      (await runtime.run(actor, simulation, "get")).view,
    );
  }
  for (
    let count = 0;
    !invalid && view.invocation_status === "ready" && count < 128;
    count++
  ) {
    if (beforeExecute && !(await beforeExecute(view))) break;
    view = decodeChannelView(
      (await runtime.run(actor, simulation, "execute")).view,
    );
  }
  return { view, invalid };
}
