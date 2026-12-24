import { afterEach, describe, expect, it, vi } from "vitest";
import ChatPage, { metadata } from "../app/chat/page";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  },
}));
vi.mock("../components/local-web-chat", () => ({
  default: () => <div>Local development chat</div>,
}));

afterEach(() => vi.unstubAllEnvs());

describe("local chat route", () => {
  it("returns not-found in production instead of serving anonymous chat", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => ChatPage()).toThrow("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
  it("retains the development UI outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(ChatPage()).not.toBeNull();
  });
});
