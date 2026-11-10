import { createSsoClient } from "@servinexa/api-client";
import { operatorApiBase } from "./operator-api";

const operator = createSsoClient({
  endpoint: () => operatorApiBase() + "/control/api/auth",
  storageKey: "servinexa-operator-sso",
  portal: "operator",
});
export const operatorSsoConfiguration = operator.configuration;
export const beginOperatorSso = operator.begin;
export const completeOperatorSso = operator.complete;
