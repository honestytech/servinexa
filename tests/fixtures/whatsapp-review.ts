import type { ControlIdentity } from "@servinexa/contracts";
import type { WhatsAppReviewConfiguration } from "../../apps/api/src/config/whatsapp-review.js";

export const reviewConfig: WhatsAppReviewConfiguration = {
  purpose: "meta-app-review-test-sender",
  testSenderConfirmed: true,
  recipientVerified: true,
  phoneNumberId: "123456789012345",
  recipient: "12025550199",
  template: "review_fixture",
  language: "fr",
  graphVersion: "v27.0",
  graphAddresses: ["157.240.1.1"],
  accessToken: "synthetic_test_token_" + "x".repeat(32),
};
export const reviewOperator: ControlIdentity = {
  actor_id: "operator.fixture",
  role: "operator",
  tenant_id: null,
  development: false,
  production_allowed: false,
};
