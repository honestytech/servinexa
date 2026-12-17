export const rolloutChannels = [
  {
    id: "web_chat",
    name: "Web Chat",
    status: "Available for approved releases",
    provider: "Servinexa-managed Runtime",
    description:
      "Run approved web-chat workflows on our managed cloud, with Production setup and activation agreed with Servinexa.",
  },
  {
    id: "ussd",
    name: "USSD",
    status: "Production qualification pending",
    provider: "Mobile operator or USSD gateway",
    description:
      "The planned connection requires provider access, a shortcode and a qualified USSD adapter. It is not yet available in managed Production.",
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    status: "Historical App Review test",
    provider: "Meta or a WhatsApp Business provider",
    description:
      "Only a fixed-recipient App Review send has been demonstrated. Its temporary authorization has expired. This is not a customer rollout or current Production authorization; any customer launch needs separate provider onboarding, connection qualification and Servinexa release authorization.",
  },
  {
    id: "messenger",
    name: "Messenger",
    status: "Not available",
    provider: "Meta business messaging",
    description:
      "A Messenger adapter is not available in this installation. A future connection needs separate provider access, implementation and qualification.",
  },
  {
    id: "sms",
    name: "SMS",
    status: "Not available",
    provider: "Mobile operator or SMS provider",
    description:
      "SMS sending and delivery receipts are not enabled. Sender approval, provider contracts and a qualified SMS adapter are separate requirements.",
  },
  {
    id: "phone",
    name: "Phone",
    status: "Not available",
    provider: "Voice or telephony provider",
    description:
      "Voice calls and IVR are not enabled. Phone numbers, call routing, provider access and a qualified voice adapter require a separate rollout.",
  },
] as const;

export const channelRoadmap = [
  {
    title: "Messaging & business inboxes",
    channels: [
      {
        id: "telegram",
        name: "Telegram",
        provider: "Telegram Bot API",
        description:
          "A planned bot adapter for customer conversations, with provider-specific consent, message handling and qualification.",
      },
      {
        id: "instagram",
        name: "Instagram Direct",
        provider: "Meta Instagram Messaging",
        description:
          "Explore professional-account messaging, subject to Meta permissions, conversation windows and a separately qualified adapter.",
      },
      {
        id: "viber",
        name: "Viber",
        provider: "Viber business messaging provider",
        description:
          "Explore approved business messaging with sender registration, provider access and separate commercial terms.",
      },
      {
        id: "line",
        name: "LINE",
        provider: "LINE Messaging API",
        description:
          "Explore official-account conversations with channel-specific consent, messaging limits and adapter qualification.",
      },
      {
        id: "wechat",
        name: "WeChat",
        provider: "WeChat Official Accounts",
        description:
          "Explore official-account messaging where provider access, regional requirements and account approval permit it.",
      },
      {
        id: "apple_business",
        name: "Apple Messages for Business",
        provider: "Apple-approved messaging provider",
        description:
          "Explore business conversations through an approved provider, with separate business registration and rollout qualification.",
      },
      {
        id: "rcs",
        name: "RCS",
        provider: "RCS business messaging provider",
        description:
          "Explore rich business messaging with brand approval, supported device and carrier coverage, and a qualified provider route.",
      },
    ],
  },
  {
    title: "Workplace & community",
    channels: [
      {
        id: "slack",
        name: "Slack",
        provider: "Slack apps and bot APIs",
        description:
          "Explore workspace conversations through an installed app with explicit workspace permissions and administrator approval.",
      },
      {
        id: "teams",
        name: "Microsoft Teams",
        provider: "Microsoft Teams app platform",
        description:
          "Explore approved Teams apps and bot conversations, subject to tenant policy, administrator consent and adapter qualification.",
      },
      {
        id: "discord",
        name: "Discord",
        provider: "Discord bot and application APIs",
        description:
          "Explore approved community-server interactions with restricted bot permissions, provider policies and a qualified adapter.",
      },
      {
        id: "google_chat",
        name: "Google Chat",
        provider: "Google Chat apps",
        description:
          "Explore Google Workspace chat apps with account permissions, administrator approval and separate connection qualification.",
      },
    ],
  },
  {
    title: "Email, apps & agents",
    channels: [
      {
        id: "email",
        name: "Email",
        provider: "Approved email provider",
        description:
          "Explore asynchronous email journeys with verified senders, consent, delivery handling and safe reply correlation.",
      },
      {
        id: "in_app",
        name: "In-app messaging",
        provider: "Your approved web or mobile application",
        description:
          "Explore embedded conversations with authenticated application sessions, explicit user permissions and a qualified client integration.",
      },
      {
        id: "push",
        name: "Push notifications",
        provider: "Approved mobile or browser push provider",
        description:
          "Explore opt-in notifications with device-token protection and delivery controls. Notifications are not a two-way conversation adapter.",
      },
      {
        id: "agents",
        name: "AI agents & MCP",
        provider: "Approved agent interfaces",
        description:
          "Explore opt-in access to selected capabilities through agents and MCP with explicit tenant authorization. This does not grant automatic access to all AI assistants.",
      },
    ],
  },
] as const;

export type PublicChannel =
  | (typeof rolloutChannels)[number]["id"]
  | (typeof channelRoadmap)[number]["channels"][number]["id"];
