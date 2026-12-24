export type ConversationChannel = "web_chat" | "whatsapp";
export type ChannelLocale = "en" | "fr";
export type ChannelInput =
  | { type: "text"; text: string }
  | { type: "selection"; choice_id: string }
  | { type: "confirmation"; confirmed: boolean };
export interface ChannelPresentation {
  message: string;
  choices?: Record<string, string>;
}
export type ChannelTranslations = Partial<
  Record<ChannelLocale, Record<string, ChannelPresentation>>
>;
export interface ConversationInteraction {
  type: "menu" | "collect" | "confirmation" | "pending" | "end";
  message: string;
  locale: ChannelLocale;
  choices?: {
    id: string;
    label: string;
    enabled: boolean;
    navigation?: boolean;
  }[];
  input_type?: "string" | "integer" | "number" | "boolean" | "null";
  input_purpose?: "phone_number" | "otp";
  data?: Record<string, string>;
}
export interface ChannelConversation {
  node_id?: string;
  context?: import("./models.js").ChannelContext;
  id: string;
  binding_id: string;
  version_id: string;
  fingerprint: string;
  sequence: number;
  interaction: ConversationInteraction;
  invalid: boolean;
  expires_at: number;
  mode: "mock" | "production" | "sandbox_http";
}
export type WhatsAppAccountMode = "business_owned" | "platform_managed";
export type WhatsAppDelivery =
  "queued" | "unknown" | "accepted" | "sent" | "delivered" | "read" | "failed";
export type WhatsAppMessage =
  | { type: "text"; text: string }
  | {
      type: "interactive";
      text: string;
      replies: { id: string; title: string }[];
    }
  | { type: "template"; name: string; locale: ChannelLocale };
export interface WhatsAppInbound {
  kind: "message";
  event_id: string;
  message_id: string;
  conversation_id: string;
  sender: string;
  sequence?: number;
  sent_at: number;
  locale: ChannelLocale;
  input?: ChannelInput;
  reply_to?: string;
}
export interface WhatsAppStatus {
  kind: "status";
  event_id: string;
  outbound_id: string;
  provider_id: string;
  status: "sent" | "delivered" | "read" | "failed";
}
export interface WhatsAppOutbound {
  id: string;
  sequence: number;
  message: WhatsAppMessage;
  status: WhatsAppDelivery;
  provider_id?: string;
  template_used?: boolean;
}
