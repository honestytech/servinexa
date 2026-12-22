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

const partnerAnnotation = "Note du partenaire : NA ; exclusion non confirmée.";
const frenchGuidance: Record<
  (typeof makutaDevCases)[number][0],
  readonly [string, string]
> = {
  "MPE-001": [
    "Encaissement accepté ; reçu et confirmation du prestataire.",
    "",
  ],
  "MPE-002": ["Rejet par l’opérateur avec « Insufficient Balance ».", ""],
  "MPE-003": [
    "Rejet par l’opérateur avec « Incorrect PIN ». Saisissez un PIN uniquement dans l’environnement de l’opérateur télécom, jamais ici ni dans MAKUTA.",
    "",
  ],
  "MPE-004": [
    "Le prestataire rejette un doublon avec « Transaction already completed ». Ne renvoyez jamais un paiement incertain pour provoquer ce cas.",
    partnerAnnotation,
  ],
  "MPE-005": [
    "Rejet par le prestataire avec « Invalid Number ».",
    partnerAnnotation,
  ],
  "MPE-006": [
    "Aucune demande de confirmation de l’opérateur ; rejet « Invalid Number ».",
    partnerAnnotation,
  ],
  "MPE-007": [
    "Annulez dans l’environnement de l’opérateur. Vérifiez le résultat final réel de MAKUTA ; arrêter le suivi local n’annule pas le paiement.",
    "",
  ],
  "MPE-008": ["Rejet par l’opérateur avec « Daily limit reached ».", ""],
  "MPE-009": [
    "Rejet par le prestataire ; aucun crédit du portefeuille partenaire. Utilisez le montant limite approuvé par MAKUTA, pas une limite inventée.",
    "",
  ],
  "MPE-010": [
    "Rejet sous le minimum ; aucun crédit du portefeuille partenaire. Le fichier répète par erreur le message de dépassement du maximum.",
    "Statut du fichier : N/A ; exclusion non confirmée.",
  ],
  "MPE-011": ["Rejet par l’opérateur avec « Account suspended ».", ""],
  "MPE-012": [
    "Montant décimal exact approuvé accepté ; reçu et confirmation du prestataire. Aucune conversion monétaire en virgule flottante.",
    "",
  ],
  "MPE-013": [
    "MAKUTA livre sa notification après configuration de la liste d’autorisation. Servinexa vérifie indépendamment le statut financier.",
    "",
  ],
  "VISA-2.1": [
    "Preuve côté prestataire : authenticationStatus=Y, eciRaw=05, CAVV présent ; aucun défi ACS. L’authentification seule ne prouve pas le paiement.",
    "",
  ],
  "VISA-2.2": [
    "Preuve côté prestataire : authenticationStatus=N, aucun CAVV ni défi ; rejet propre. Vérifiez indépendamment le résultat financier.",
    "",
  ],
  "VISA-2.10a": [
    "Défi ACS hébergé par le prestataire ou l’émetteur, puis authenticationStatus=Y, eciRaw=05, CAVV présent. Ne saisissez jamais ici de données de carte, d’OTP ou de CAVV.",
    partnerAnnotation,
  ],
  "VISA-2.8": [
    "Preuve côté prestataire : authenticationStatus=U ou erreur de délai. Gardez le paiement incertain non résolu, reprenez par une vérification en lecture seule et ne répétez jamais automatiquement la création financière.",
    "",
  ],
};

export function makutaCaseGuidance(
  testCase: (typeof makutaDevCases)[number],
  french: boolean,
): readonly [string, string] {
  return french ? frenchGuidance[testCase[0]] : [testCase[2], testCase[3]];
}

export function makutaCaseOperator(id: string): string {
  return id.startsWith("MPE-") ? "DRC_MPESA" : "DRC_VISA_CNP";
}
