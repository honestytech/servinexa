import { verifyOmnichannel } from "../../scripts/verify-omnichannel.ts";
import { CONTROL_TOKENS, WHATSAPP_ACCOUNT, whatsappKeys } from "./fixture-data.ts";

export async function omnichannelDemo(api: string) {
  const result = await verifyOmnichannel(api, {
    admin: CONTROL_TOKENS.admin,
    account: WHATSAPP_ACCOUNT,
    webhookKey: whatsappKeys().get(WHATSAPP_ACCOUNT)!,
  });
  console.log(JSON.stringify(result, null, 2));
}
