/** Asset access is not workspace verification or permission to execute production flows. */
export interface MetaOnboardingAssets {
  metaAppId: string;
  wabaId: string;
  phoneNumberId: string;
  graphVersion: string;
  expiresAt: number;
}
export type MetaOnboardingStatus =
  | "pending"
  | "recovery_required"
  | "ready_to_commit"
  | "connected"
  | "cancelled"
  | "expired";
export interface MetaOnboardingView {
  id: string;
  status: MetaOnboardingStatus;
  expiresAt: number;
  assets?: MetaOnboardingAssets;
}
export interface MetaOnboardingStart {
  idempotencyKey: string;
  confirmProviderCalls: true;
}
export interface MetaOnboardingComplete {
  state: string;
  code: string;
  confirmProviderCalls: true;
}
export interface MetaOnboardingLaunch extends MetaOnboardingView {
  state: string;
  appId: string;
  configurationId: string;
  graphVersion: string;
  embeddedSignupVersion: "v4";
}
