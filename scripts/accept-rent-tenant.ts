import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type {
  OperationRunRequest,
  OperationRunView,
} from "@servinexa/contracts";
import {
  readProtectedRentJson,
  readProtectedRentText,
  rentTenantConfiguration,
} from "../apps/api/dist/integrations/rent-tenant/configuration.js";
import { loadRentTenantDemo } from "./rent-tenant-demo.ts";

const directory = process.env.SERVINEXA_RENT_LOCAL_DIRECTORY ?? "";
let phase = "private operator handoff";
let enrollmentAttempted = false;
let enrollmentOutcome = "not_attempted";
const checked = new Set<string>();
const identifier = () => randomBytes(16).toString("hex");
function fail(): never {
  throw new Error("LIVE_TENANT_ACCEPTANCE_INCOMPLETE");
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || !value || value.length > maximum)
    return fail();
  return value;
}
async function main() {
  if (
    !process.argv.includes("--confirm-enrollment") ||
    !isAbsolute(directory) ||
    process.env.NODE_ENV === "production"
  )
    return fail();
  const info = object(
    readProtectedRentJson(join(directory, "connection-info.json")),
  );
  const admission = object(
    readProtectedRentJson(join(directory, "admission.json")),
  );
  const acceptance = object(
    readProtectedRentJson(join(directory, "acceptance.json")),
  );
  const enrollment = object(admission.enrollment);
  const origin = new URL(text(info.api_url, 128));
  if (
    origin.protocol !== "http:" ||
    !["127.0.0.1", "[::1]"].includes(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    admission.api_origin !== "https://rent.servinexa.com" ||
    !/^[a-f0-9]{32}$/.test(text(info.application_id, 32)) ||
    info.application_id !== admission.application_id ||
    typeof admission.unlinked_subject !== "string" ||
    admission.unlinked_subject === admission.subject
  )
    return fail();
  const invitation = text(acceptance.invitation_code, 43);
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(invitation) ||
    createHash("sha256").update(invitation).digest("hex") !==
      enrollment.invitation_sha256
  )
    return fail();
  const rentalLabel = text(acceptance.rental_choice_prefix, 40);
  const period = text(acceptance.period, 32);
  const primary = readProtectedRentText(
    join(directory, "local-access.txt"),
  ).trim();
  const unlinked = readProtectedRentText(
    join(directory, "unlinked-access.txt"),
  ).trim();
  if (
    ![primary, unlinked].every((value) =>
      /^[A-Za-z0-9_-]{32,128}$/.test(value),
    ) ||
    primary === unlinked
  )
    return fail();
  const configuration = rentTenantConfiguration(
    readProtectedRentJson(join(directory, "connection.json")),
    Date.now() / 1000,
  );
  const connection = configuration.connections.find(
    (item) =>
      item.application_id === info.application_id &&
      item.tenant_id === admission.tenant_id,
  );
  if (!connection) return fail();
  const document = loadRentTenantDemo(connection);
  const app = info.application_id as string;
  const reads = new Set([
    "rent.tenant.leases",
    "rent.tenant.lease",
    "rent.tenant.charges",
    "rent.tenant.charge",
    "rent.tenant.payments",
    "rent.tenant.receipts",
  ]);
  async function request(
    run: string,
    token: string,
    source: OperationRunRequest,
  ) {
    const reply = await fetch(
      new URL(
        `/api/v1/control/studio/apps/${app}/operation-runs/${run}`,
        origin,
      ),
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify(source),
      },
    );
    if (!reply.ok) return fail();
    const chunks: Uint8Array[] = [];
    let length = 0;
    if (!reply.body) return fail();
    const reader = reply.body.getReader();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > 256 * 1024) {
          await reader.cancel();
          return fail();
        }
        chunks.push(chunk.value);
      }
    } finally {
      reader.releaseLock();
    }
    const value = JSON.parse(
      Buffer.concat(chunks).toString("utf8"),
    ) as OperationRunView;
    if (
      value.mode !== "registered_operations" ||
      value.run_id !== run ||
      !Number.isSafeInteger(value.revision) ||
      !value.interaction
    )
      return fail();
    return value;
  }
  function session(token: string, sourceDocument = document) {
    const run = identifier();
    let view: OperationRunView;
    async function send(
      operation: OperationRunRequest["operation"],
      extra: Partial<OperationRunRequest> = {},
    ) {
      view = await request(run, token, {
        document: sourceDocument,
        operation,
        ...(view ? { revision: view.revision } : {}),
        ...extra,
      });
      return view;
    }
    async function settleReads() {
      for (let count = 0; view.pending?.status === "ready"; count++) {
        if (count >= 8 || !reads.has(view.pending.capability_id)) return fail();
        const operation = view.pending.capability_id;
        await send("execute", { confirmed: true });
        if (
          view.last_operation?.capability_id !== operation ||
          view.last_operation.status !== "succeeded" ||
          !view.last_operation.dispatched ||
          view.interaction.node_id === "unavailable" ||
          view.status === "unknown"
        )
          return fail();
        checked.add(operation);
      }
    }
    async function choose(label: string, prefix = false) {
      const choices =
        view.interaction.choices?.filter(
          (choice) =>
            choice.enabled &&
            (prefix ? choice.label.startsWith(label) : choice.label === label),
        ) ?? [];
      if (choices.length !== 1) return fail();
      await send("input", {
        turn_id: identifier(),
        event: JSON.stringify({ type: "selection", choice_id: choices[0]!.id }),
      });
      await settleReads();
    }
    async function find(label: string, next: string) {
      for (let page = 0; page < 32; page++) {
        const matches =
          view.interaction.choices?.filter(
            (choice) => choice.enabled && choice.label.startsWith(label),
          ) ?? [];
        if (matches.length) return choose(label, true);
        if (
          !view.interaction.choices?.some(
            (choice) => choice.enabled && choice.label === next,
          )
        )
          return fail();
        await choose(next);
      }
      return fail();
    }
    async function paginate(label: string) {
      for (
        let page = 0;
        view.interaction.choices?.some(
          (choice) => choice.enabled && choice.label === label,
        );
        page++
      ) {
        if (page >= 32) return fail();
        await choose(label);
      }
    }
    return {
      send,
      choose,
      find,
      paginate,
      settleReads,
      get view() {
        return view;
      },
    };
  }
  phase = "authorized discovery before enrollment";
  const discovery = session(primary);
  await discovery.send("create");
  await discovery.choose("My rentals");
  phase = "explicit invitation confirmation";
  const enrollmentRun = session(primary);
  await enrollmentRun.send("create");
  await enrollmentRun.choose("Add my rental");
  await enrollmentRun.send("input", {
    turn_id: identifier(),
    event: JSON.stringify({ type: "value", value: invitation }),
  });
  if (
    enrollmentRun.view.interaction.type !== "confirmation" ||
    enrollmentRun.view.pending?.capability_id !== "rent.tenant.enroll"
  )
    return fail();
  await enrollmentRun.send("confirm", {
    confirmed: true,
    input_digest: enrollmentRun.view.pending.input_digest,
  });
  phase = "single approved enrollment dispatch";
  enrollmentAttempted = true;
  const enrollmentInvocation = enrollmentRun.view.pending!.invocation_id;
  try {
    await enrollmentRun.send("execute", { confirmed: true });
    enrollmentOutcome =
      enrollmentRun.view.interaction.node_id === "linked" &&
      enrollmentRun.view.last_operation?.status === "succeeded" &&
      enrollmentRun.view.last_operation.dispatched
        ? "succeeded"
        : enrollmentRun.view.pending?.status === "unknown" ||
            enrollmentRun.view.status === "unknown"
          ? "unknown"
          : "failed";
  } catch {
    await enrollmentRun.send("get", { invocation_id: enrollmentInvocation });
    const outcome = enrollmentRun.view.last_operation;
    enrollmentOutcome =
      !outcome?.dispatched || outcome.status === "failed"
        ? "failed"
        : outcome.status === "succeeded" &&
            enrollmentRun.view.interaction.node_id === "linked"
          ? "succeeded"
          : "unknown";
  }
  if (enrollmentOutcome === "failed") return fail();
  checked.add("rent.tenant.enroll");
  phase = "post-enrollment discovery and authoritative activation";
  const journey = session(primary);
  await journey.send("create");
  await journey.choose("My rentals");
  await journey.find(rentalLabel, "More rentals");
  if (journey.view.interaction.node_id !== "lease_menu") {
    phase = "authoritative deposit gate (no payment or activation attempted)";
    return fail();
  }
  phase = "scoped rent balance and refresh";
  await journey.choose("View rent balance");
  await journey.find(period + " | ", "More periods");
  await journey.choose("Refresh balance");
  await journey.choose("Back to rental");
  phase = "scoped rent payment history";
  await journey.choose("My payments");
  await journey.choose("Rent payments");
  await journey.find(period + " | ", "More periods");
  await journey.paginate("Next payment");
  await journey.choose("Back to rental");
  phase = "scoped deposit and allocated-rent receipts";
  await journey.choose("My payments");
  await journey.choose("Deposit / advance payments");
  await journey.paginate("Next payment");
  phase = "unlinked identity rejection";
  const unlinkedDiscovery = session(unlinked);
  await unlinkedDiscovery.send("create");
  await unlinkedDiscovery.choose("My rentals");
  if (unlinkedDiscovery.view.interaction.node_id !== "welcome") return fail();
  const probe = JSON.parse(document.definition);
  probe.entry = "load_lease";
  probe.variables.lease_key.default = text(enrollment.lease_id, 64);
  const outsider = session(unlinked, {
    ...document,
    definition: JSON.stringify(probe),
  });
  await outsider.send("create");
  if (outsider.view.pending?.capability_id !== "rent.tenant.lease")
    return fail();
  await outsider.send("execute", { confirmed: true });
  if (
    outsider.view.interaction.node_id !== "unavailable" ||
    outsider.view.last_operation?.error_code !== "FORBIDDEN" ||
    outsider.view.last_operation?.dispatched !== true ||
    checked.size !== 7
  )
    return fail();
  phase = "complete";
}

void main()
  .then(() => {
    writeFileSync(
      join(directory, "acceptance-result-" + identifier() + ".json"),
      JSON.stringify(
        {
          live_acceptance: "passed",
          enrollment_outcome: enrollmentOutcome,
          reconciled_by_discovery: enrollmentOutcome === "unknown",
          operations: [...checked].sort(),
          unlinked_identity_rejected: true,
          payment_collection_attempted: false,
        },
        null,
        2,
      ) + "\n",
      { mode: 0o600, flag: "wx" },
    );
    console.log(
      "PASS live tenant enrollment, discovery, scoped reads and unlinked identity rejection. No payment collection.",
    );
  })
  .catch(() => {
    console.error(
      `Live acceptance incomplete at: ${phase}. ${enrollmentAttempted ? "Enrollment was not retried; reconcile only through authorized lease discovery." : "No enrollment attempted."}`,
    );
    process.exitCode = 1;
  });
