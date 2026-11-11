export interface PhoneVerificationSettings {
  available: boolean;
  revision: number;
  enabled: boolean;
  account_sid: string;
  service_sid: string;
  credential_configured: boolean;
}

export interface PhoneVerificationChange {
  revision: number;
  enabled: boolean;
  account_sid: string;
  service_sid: string;
  auth_token?: string;
}

export interface PhoneVerificationTest {
  id: string;
  status: "phone" | "code" | "approved" | "cancelled";
  expires_at: number;
  error?: "invalid" | "unavailable" | "limited" | "expired";
}

export const internationalPhone = (value: string) =>
  /^\+[1-9][0-9]{7,14}$(?![\s\S])/.test(value);
