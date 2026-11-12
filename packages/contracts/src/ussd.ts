export interface UssdFields {
  SEQUENCE: string;
  END_OF_SESSION: "TRUE" | "FALSE";
  LANGUAGE: "ENG";
  SESSION_ID: string;
  SERVICE_KEY: string;
  USSD_BODY: string;
  MOBILE_NUMBER: string;
}
export interface UssdSessionResponse {
  id: string;
  response: { USSD_BODY: string; END_OF_SESSION: "TRUE" | "FALSE" };
}
export type ChannelUsage =
  | { configured: false }
  | {
      configured?: true;
      requests: string;
      sessions: string;
      response_characters: string;
      billing_enabled: false;
    };
