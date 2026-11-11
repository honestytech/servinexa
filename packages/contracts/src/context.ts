import type { ChannelContext, ScalarSchema } from "./models.js";

export const channelContextFields = {
  "context.channel": { type: "string", minLength: 1, maxLength: 16 },
  "context.user_id": { type: "string", minLength: 1, maxLength: 128 },
  "context.conversation_id": { type: "string", minLength: 1, maxLength: 64 },
} as const satisfies Record<string, ScalarSchema>;

export function isChannelContextField(
  name: string,
): name is keyof typeof channelContextFields {
  return Object.hasOwn(channelContextFields, name);
}

export function channelContextValue(
  context: ChannelContext | undefined,
  name: string,
) {
  if (!context || !isChannelContextField(name)) return undefined;
  return context[name.slice("context.".length) as keyof ChannelContext];
}
