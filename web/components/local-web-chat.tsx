"use client";

import { useMemo, useState } from "react";
import { ControlClient } from "@servinexa/api-client";
import WebChat, { type WebChatTransport } from "./web-chat";
import { Button, Card, Input, Label } from "./ui";

export default function LocalWebChat() {
  const [token, setToken] = useState(""),
    [binding, setBinding] = useState(""),
    [client, setClient] = useState<ControlClient | null>(null);
  const transport = useMemo<WebChatTransport | null>(
    () =>
      client
        ? {
            start: (binding, id, locale) =>
              client.startChat(binding, id, locale),
            get: (id) => client.chat(id),
            send: (id, message, sequence, input) =>
              client.chatInput(id, message, sequence, input),
          }
        : null,
    [client],
  );
  return (
    <main>
      <Card className="card">
        <h1>Local embedded Web Chat</h1>
        <p>
          Development authentication only. No production credentials or
          providers.
        </p>
        {!client && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              setClient(new ControlClient(token));
              setToken("");
            }}
          >
            <Label htmlFor="chat-binding">Published Web Chat binding ID</Label>
            <Input
              id="chat-binding"
              value={binding}
              onChange={(event) => setBinding(event.target.value)}
              required
            />
            <Label htmlFor="chat-token">Development chat token</Label>
            <Input
              id="chat-token"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              required
              autoComplete="off"
            />
            <Button type="submit">Connect chat</Button>
          </form>
        )}
        {transport && (
          <WebChat
            bindingId={binding}
            transport={transport}
            storageKey="servinexa-embedded-chat"
          />
        )}
      </Card>
    </main>
  );
}
