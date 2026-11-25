export type WhatsAppReviewOutcome = "accepted" | "rejected" | "unknown";
export interface WhatsAppReviewDiagnostic {
  code: 10 | 190 | 200 | 131030 | 132000 | 132001;
}
export type WhatsAppReviewResult =
  | { outcome: "rejected"; diagnostic?: WhatsAppReviewDiagnostic }
  | { outcome: "accepted" | "unknown" };
export type WhatsAppReviewStatus =
  | { configured: false }
  | {
      configured: true;
      template: string;
      language: string;
      masked_recipient: string;
      outcome: WhatsAppReviewOutcome | null;
    };
export interface WhatsAppReviewConfirmation {
  challenge: string;
  expires_at: number;
}
export interface WhatsAppReviewSend {
  challenge: string;
  confirmed: true;
}
