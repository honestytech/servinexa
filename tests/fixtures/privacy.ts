import { parsePrivacyPolicy } from "../../apps/api/src/config/privacy.js";

export const privacyOperators = [
  { uid: 21001, reference: "10000000-0000-4000-8000-000000000001" },
  { uid: 21002, reference: "10000000-0000-4000-8000-000000000002" },
] as const;
export const privacyNow = 10000.25;
export function privacyPolicySource() {
  return {
    enabled: true,
    deployment: "servinexa-demo-privacy-fixture",
    operators: [...privacyOperators],
    planSeconds: 100,
    exportLimit: 1000,
    retention: {
      enabled: true,
      batchSize: 10,
      rowBudget: 100,
      tombstoneCapacity: 1000,
      markets: [
        {
          marketId: "synthetic-market",
          retentionSeconds: 100,
          legalHold: false,
          approval: {
            reference: "fixture-approval",
            approvedBy: "fixture-policy-reviewer",
            approvedAt: 1,
            expiresAt: 20000,
          },
          assignments: [
            {
              tenantId: "default",
              applicationId: "app",
              environment: "sandbox",
              legalHold: false,
            },
          ],
        },
      ],
    },
  };
}
export const privacyPolicy = () =>
  parsePrivacyPolicy(JSON.stringify(privacyPolicySource()), privacyNow)!;
