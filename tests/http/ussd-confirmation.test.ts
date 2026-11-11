import { expect, it } from "vitest";
import { renderUssd } from "../../apps/api/src/application/ussd.js";

it.each(["en", "fr"])(
  "renders submission values before the two numbered confirmation choices (%s)",
  (locale) => {
    const result = renderUssd(
      {
        type: "confirmation",
        node_id: "submit",
        capability: "submit",
        message: "Review this request.",
        locale,
      },
      false,
      {
        category: "support",
        description: "Owned request",
        amount: 9223372036854775807n,
      },
    );
    expect(result.END_OF_SESSION).toBe("FALSE");
    expect(result.USSD_BODY).toContain("category: support");
    expect(result.USSD_BODY).toContain("description: Owned request");
    expect(result.USSD_BODY).toContain("amount: 9223372036854775807");
    expect(
      result.USSD_BODY.endsWith(
        locale === "fr" ? "1. Confirmer\n2. Annuler" : "1. Confirm\n2. Cancel",
      ),
    ).toBe(true);
  },
);
