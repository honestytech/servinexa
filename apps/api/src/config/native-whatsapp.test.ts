import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nativeWhatsApp,
  nativeWhatsAppConfiguration,
} from "./native-whatsapp.js";

const connection = () => ({
  market_id: "owned-CD",
  tenant_id: "owned",
  application_id: "1".repeat(32),
  binding_id: "2".repeat(32),
  version_id: "3".repeat(32),
  fingerprint: "a".repeat(64),
  approval_ref: "owned-approval",
  approved_at: 100,
  expires_at: 1000,
  provider_connection_id: "4".repeat(32),
  provider_revision: 1,
  account_sid: "AC" + "5".repeat(32),
  whatsapp_number: "+243000000080",
  webhook_url:
    "https://owned.example/channels/whatsapp/twilio/" +
    "4".repeat(32) +
    "/webhook",
  locale: "fr",
  eligibility: {
    country: "CD",
    sector: "service",
    channel: "whatsapp",
    provider: "whatsapp_bsp",
    runtime_placement: "managed_gcp",
    processing_region: "owned-region",
  },
  integrations: [],
  grants: [
    {
      capability_id: "owned.submit",
      version: "1.0",
      permission: "owned.submit",
      risks: ["R1"],
    },
  ],
  secrets: [],
});
describe("protected native WhatsApp configuration", () => {
  it("requires explicit deployment approval and a private duplicate-free protected snapshot", () => {
    const directory = realpathSync(
      mkdtempSync(join(tmpdir(), "servinexa-whatsapp-config-")),
    );
    const path = join(directory, "approved.json");
    try {
      const source = {
        schema_version: 1,
        connections: [
          { ...connection(), approved_at: 100.25, expires_at: 1000.5 },
        ],
      };
      writeFileSync(path, JSON.stringify(source), { mode: 0o600 });
      const env = {
        DEPLOY_ID: "owned-deployment",
        SERVINEXA_NATIVE_WHATSAPP: "twilio",
        SERVINEXA_NATIVE_WHATSAPP_APPROVED: "owned-deployment",
        SERVINEXA_NATIVE_WHATSAPP_CONFIG_FILE: path,
      };
      expect(nativeWhatsApp(env)).toEqual(source);
      expect(nativeWhatsApp({})).toBeUndefined();
      expect(() =>
        nativeWhatsApp({
          ...env,
          SERVINEXA_NATIVE_WHATSAPP_APPROVED: "another",
        }),
      ).toThrow();
      writeFileSync(
        path,
        '{"schema_version":1,"schema_version":1,"connections":[]}',
      );
      expect(() => nativeWhatsApp(env)).toThrow();
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
  it("rejects ambiguous routes, wrong markets and webhook URL aliases", () => {
    const item = connection();
    for (const changed of [
      { eligibility: { ...item.eligibility, channel: "ussd" } },
      { eligibility: { ...item.eligibility, provider: "meta_cloud" } },
      { webhook_url: item.webhook_url + "?unapproved=1" },
      { webhook_url: item.webhook_url.replace("https:", "http:") },
      { unapproved: true },
    ])
      expect(() =>
        nativeWhatsAppConfiguration({
          schema_version: 1,
          connections: [{ ...item, ...changed }],
        }),
      ).toThrow();
    expect(() =>
      nativeWhatsAppConfiguration({
        schema_version: 1,
        connections: [
          item,
          {
            ...item,
            binding_id: "6".repeat(32),
            whatsapp_number: "+243000000081",
          },
        ],
      }),
    ).toThrow();
  });
  it("does not grant arbitrary capability risks, credentials or private egress", () => {
    for (const changed of [
      {
        grants: [
          {
            capability_id: "owned.submit",
            version: "1.0",
            permission: "owned.submit",
            risks: ["anything"],
          },
        ],
      },
      {
        secrets: [
          {
            revision: "owned",
            reference: "owned",
            environment: "invalid-name",
          },
        ],
      },
      {
        integrations: [
          {
            tenant_id: "other",
            egress: { origin: "https://127.0.0.1", addresses: ["127.0.0.1"] },
          },
        ],
      },
    ])
      expect(() =>
        nativeWhatsAppConfiguration({
          schema_version: 1,
          connections: [{ ...connection(), ...changed }],
        }),
      ).toThrow();
  });
});
