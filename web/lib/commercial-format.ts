// Format the integer and fraction separately: balances can exceed Number's precision.
export function commercialAmount(
  amount: string,
  currency: string,
  exponent: number,
  language: "en" | "fr",
): string {
  if (
    !/^-?\d+$/.test(amount) ||
    !Number.isInteger(exponent) ||
    exponent < 0 ||
    exponent > 12
  )
    return "—";
  const value = BigInt(amount);
  const absolute = value < BigInt(0) ? -value : value;
  const scale = BigInt(10) ** BigInt(exponent);
  const locale = language === "fr" ? "fr-FR" : "en-US";
  const integer = new Intl.NumberFormat(locale).format(absolute / scale);
  const separator = language === "fr" ? "," : ".";
  const fraction = exponent
    ? separator + (absolute % scale).toString().padStart(exponent, "0")
    : "";
  return `${value < BigInt(0) ? "−" : ""}${integer}${fraction} ${currency}`;
}

export function commercialQuantity(
  value: string,
  language: "en" | "fr",
): string {
  return /^\d+$/.test(value)
    ? new Intl.NumberFormat(language === "fr" ? "fr-FR" : "en-US").format(
        BigInt(value),
      )
    : "—";
}
