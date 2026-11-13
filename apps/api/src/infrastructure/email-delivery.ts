import type { EmailAuthConfiguration } from "../config/email-auth.js";

export interface EmailCodeDelivery {
  send(email: string, code: string, language: "en" | "fr"): Promise<void>;
}

export class ResendEmailCodeDelivery implements EmailCodeDelivery {
  constructor(
    private readonly config: EmailAuthConfiguration,
    private readonly request: typeof fetch = globalThis.fetch,
  ) {}

  async send(email: string, code: string, language: "en" | "fr") {
    const french = language === "fr";
    const response = await this.request("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: "Bearer " + this.config.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [email],
        subject: french ? "Votre code Servinexa" : "Your Servinexa code",
        text: french
          ? `Votre code Servinexa : ${code}\nIl expire dans 10 minutes. Ne le partagez pas. Si vous n’avez pas demandé ce code, ignorez ce message.`
          : `Your Servinexa code: ${code}\nIt expires in 10 minutes. Do not share it. If you did not request this code, ignore this message.`,
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Email delivery rejected");
  }
}
