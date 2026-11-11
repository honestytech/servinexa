import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "./render";
import WebChat, { type WebChatTransport } from "../components/web-chat";
import type { ChannelConversation } from "@servinexa/contracts";

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});
const conversation = (sequence = 0): ChannelConversation => ({
  id: "a".repeat(32),
  binding_id: "b".repeat(32),
  version_id: "c".repeat(32),
  fingerprint: "f".repeat(64),
  sequence,
  interaction: {
    type: "collect",
    message: "Synthetic prompt",
    locale: "en",
    input_type: "string",
  },
  invalid: false,
  expires_at: 1800000000,
  mode: "mock",
});
it("retries a lost response with the same message identity and sequence rather than duplicating input", async () => {
  const send = vi
    .fn()
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockResolvedValueOnce(conversation(1));
  const transport: WebChatTransport = {
    start: vi.fn().mockResolvedValue(conversation()),
    get: vi.fn(),
    send,
  };
  render(<WebChat bindingId={"b".repeat(32)} transport={transport} />);
  fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
  await screen.findByLabelText("Chat input");
  fireEvent.change(screen.getByLabelText("Chat input"), {
    target: { value: "synthetic" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send chat input" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Retry chat request" }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  expect(screen.getByRole("log")).toHaveTextContent("Synthetic prompt");
});
it("restores only a public conversation handle and renders French confirmation/completion without private state", async () => {
  sessionStorage.setItem("chat:" + "b".repeat(32), "a".repeat(32));
  const initial = conversation();
  initial.interaction = {
    type: "confirmation",
    message: "Confirmez la demande",
    locale: "fr",
  };
  const final = conversation(1);
  final.interaction = {
    type: "end",
    message: "Terminé",
    locale: "fr",
    data: { reference: "mock-001" },
  };
  const transport: WebChatTransport = {
    start: vi.fn(),
    get: vi.fn().mockResolvedValue(initial),
    send: vi.fn().mockResolvedValue(final),
  };
  render(
    <WebChat
      bindingId={"b".repeat(32)}
      transport={transport}
      storageKey="chat"
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Confirmer" }));
  await screen.findByText("Discussion terminée");
  expect(transport.get).toHaveBeenCalledWith("a".repeat(32));
  expect(screen.getByRole("log")).toHaveTextContent("mock-001");
  expect(sessionStorage.getItem("chat:" + "b".repeat(32))).toBe("a".repeat(32));
});
it("masks OTP input and never places a submitted code in chat history or browser storage", async () => {
  const initial = conversation();
  initial.interaction.input_purpose = "otp";
  const final = conversation(1);
  final.interaction = { type: "end", message: "Submitted", locale: "en" };
  const transport: WebChatTransport = {
    start: vi.fn().mockResolvedValue(initial),
    get: vi.fn(),
    send: vi.fn().mockResolvedValue(final),
  };
  render(
    <WebChat
      bindingId={"b".repeat(32)}
      transport={transport}
      storageKey="otp-chat"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
  const input = await screen.findByLabelText("Chat input");
  expect(input).toHaveAttribute("type", "password");
  expect(input).toHaveAttribute("autocomplete", "one-time-code");
  fireEvent.change(input, { target: { value: "654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Send chat input" }));
  await screen.findByText("Conversation complete");
  expect(screen.getByRole("log")).not.toHaveTextContent("654321");
  expect(JSON.stringify(sessionStorage)).not.toContain("654321");
});
