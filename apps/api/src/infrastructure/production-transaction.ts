import { ControlRejected } from "../application/control-policy.js";

export class ProductionTransactionRetryRequired extends ControlRejected {
  readonly retryable = true;
  constructor(code = "SCOPED_PRODUCTION_RETRY_REQUIRED") {
    super(409, code);
  }
}

export const productionTransactionError = (
  error: unknown,
  code = "SCOPED_PRODUCTION_RETRY_REQUIRED",
) =>
  error !== null &&
  typeof error === "object" &&
  "code" in error &&
  typeof error.code === "string" &&
  ["55P03", "40P01", "40001", "57014"].includes(error.code)
    ? new ProductionTransactionRetryRequired(code)
    : error;
