export const validProductionReason = (
  value: unknown,
  isCredential: (value: string) => boolean,
): value is string =>
  typeof value === "string" &&
  !!value.trim() &&
  value.length <= 1000 &&
  value.isWellFormed() &&
  !isCredential(value) &&
  !isCredential(value.trim()) &&
  !/(?:Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(value);
