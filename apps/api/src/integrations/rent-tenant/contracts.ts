import {
  parseCapability,
  type CapabilityVersion,
  type ResponseObjectSchema,
  type ScalarSchema,
  type ValueSchema,
} from "@servinexa/contracts";

const text = (maxLength: number): ScalarSchema => ({
  type: "string",
  maxLength,
});
const object = (
  properties: Record<string, ValueSchema>,
): ResponseObjectSchema => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/** Credential-free contracts matching the authored rent-service Studio bundle. */
export function rentTenantCapabilities(
  options: { support_enabled?: boolean } = {},
): CapabilityVersion[] {
  const page = {
    cursor: text(36),
    page_size: { ...text(1), enum: ["1", "2", "3"] },
  };
  const lease = { lease_id: text(64) };
  const charge = { ...lease, charge_id: text(64) };
  const items: ValueSchema = {
    type: "array",
    maxItems: 32,
    items: {
      type: "object",
      properties: { label: text(120), value: text(64) },
      required: ["label", "value"],
      additionalProperties: false,
    },
  };
  const history = {
    payment_text: text(3500),
    next_cursor: text(36),
    has_more: { type: "boolean" } as ScalarSchema,
  };
  function capability(
    name: string,
    inputs: Record<string, ValueSchema>,
    outputs: Record<string, ValueSchema>,
    write = false,
  ): CapabilityVersion {
    const id = `rent.tenant.${name}`;
    return parseCapability({
      id,
      contract_version: write ? "1.0" : "1.1",
      inputs: object(inputs),
      outputs: object(outputs),
      execution: {
        kind: "generic_operation",
        operation_id: id,
        operation_version: "1.0",
      },
      policy: {
        effect: write ? "write" : "read",
        risk: write ? "R1" : "R0",
        confirmation_required: write,
      },
    });
  }
  return [
    capability("leases", page, {
      items,
      next_cursor: text(36),
      cleared_code: text(43),
    }),
    capability(
      "enroll",
      { invitation_code: text(43) },
      { result: text(16), cleared_code: text(43) },
      true,
    ),
    capability("lease", lease, {
      unit_label: text(128),
      activation_status: text(16),
      deposit_currency: text(3),
      deposit_required_minor: text(22),
      deposit_paid_minor: text(22),
      deposit_balance_minor: text(22),
      deposit_balance_display: text(100),
    }),
    capability(
      "charges",
      { ...lease, ...page },
      { items, next_cursor: text(36) },
    ),
    capability("charge", charge, {
      period: text(128),
      currency: text(3),
      amount_minor: text(18),
      paid_minor: text(18),
      balance_minor: text(18),
      status: text(16),
      balance_display: text(100),
      paid_display: text(100),
    }),
    capability("payments", { ...charge, ...page }, history),
    capability("receipts", { ...lease, ...page }, history),
    ...(options.support_enabled === true
      ? [
          capability("support", lease, {
            contact_available: { type: "boolean" },
            phone: text(16),
            email: text(254),
            whatsapp_url: text(64),
          }),
        ]
      : []),
  ];
}
