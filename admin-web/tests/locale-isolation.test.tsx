import { expect, it } from "vitest";

it("clears both current and legacy locale cookies after each Admin test", ({
  onTestFinished,
}) => {
  document.cookie = "signal-studio-language=fr; Path=/";
  document.cookie = "servinexa-language=fr; Path=/";

  onTestFinished(() => {
    expect(document.cookie).not.toContain("signal-studio-language=");
    expect(document.cookie).not.toContain("servinexa-language=");
  });
});
