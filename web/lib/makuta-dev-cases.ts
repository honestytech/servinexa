export const makutaDevCases = [
  [
    "MPE-001",
    "Successful transaction",
    "Accepted collection; provider receipt and confirmation.",
    "",
  ],
  [
    "MPE-002",
    "Insufficient balance",
    'Operator rejects with "Insufficient Balance".',
    "",
  ],
  [
    "MPE-003",
    "Wrong PIN",
    'Operator rejects with "Incorrect PIN". Enter a PIN only in the telecom operator environment, never here or in MAKUTA.',
    "",
  ],
  [
    "MPE-004",
    "Duplicate transaction",
    'Provider rejects a duplicate with "Transaction already completed". Never resend an uncertain payment to manufacture this case.',
    "Partner note: NA; exclusion not confirmed.",
  ],
  [
    "MPE-005",
    "Wrong recipient number",
    'Provider rejects with "Invalid Number".',
    "Partner note: NA; exclusion not confirmed.",
  ],
  [
    "MPE-006",
    "Unregistered M-Pesa subscriber",
    'No operator push; "Invalid Number" rejection.',
    "Partner note: NA; exclusion not confirmed.",
  ],
  [
    "MPE-007",
    "Cancellation before confirmation",
    "Cancel in the operator environment. Verify MAKUTA's actual final result; stopping local tracking is not cancellation.",
    "",
  ],
  [
    "MPE-008",
    "Daily limit exceeded",
    'Operator rejects with "Daily limit reached".',
    "",
  ],
  [
    "MPE-009",
    "Above configured amount limit",
    "Provider rejects; no partner-wallet credit. Use MAKUTA's approved boundary amount, not an invented limit.",
    "",
  ],
  [
    "MPE-010",
    "Below configured amount limit",
    "Below-minimum rejection; no partner-wallet credit. The workbook mistakenly repeats the maximum-limit message.",
    "Workbook status: N/A; exclusion not confirmed.",
  ],
  [
    "MPE-011",
    "Blocked or suspended account",
    'Operator rejects with "Account suspended".',
    "",
  ],
  [
    "MPE-012",
    "Decimal amount",
    "Exact approved decimal amount accepted; provider receipt and confirmation. No floating-point money conversion.",
    "",
  ],
  [
    "MPE-013",
    "Callback delivery",
    "MAKUTA delivers its callback after whitelisting configuration. Servinexa verifies financial status independently.",
    "",
  ],
  [
    "VISA-2.1",
    "Successful frictionless authentication",
    "Provider evidence: authenticationStatus=Y, eciRaw=05, CAVV present; no ACS challenge. Authentication alone is not proof of payment.",
    "",
  ],
  [
    "VISA-2.2",
    "Unsuccessful frictionless authentication",
    "Provider evidence: authenticationStatus=N, no CAVV, no challenge; clean decline. Verify the financial result independently.",
    "",
  ],
  [
    "VISA-2.10a",
    "Successful step-up authentication",
    "Provider/issuer-hosted ACS challenge, then authenticationStatus=Y, eciRaw=05, CAVV present. Never enter card data, OTP or CAVV here.",
    "Partner note: NA; exclusion not confirmed.",
  ],
  [
    "VISA-2.8",
    "Authentication timeout",
    "Provider evidence: authenticationStatus=U or timeout error. Keep uncertain payment unresolved, recover by read-only verification and never automatically repeat financial creation.",
    "",
  ],
] as const;

export function makutaCaseOperator(id: string): string {
  return id.startsWith("MPE-") ? "DRC_MPESA" : "DRC_VISA_CNP";
}
