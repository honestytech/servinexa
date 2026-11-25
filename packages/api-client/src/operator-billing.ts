import type {
  OperatorBillingKind,
  OperatorBillingRecord,
  OperatorTariff,
  OperatorCostPeriod,
  OperatorCostUsage,
  OperatorCostSnapshot,
  OperatorStatement,
  OperatorReconciliationRequest,
  OperatorReconciliation,
  OperatorStatementPayment,
  OperatorStatementBalance,
} from "@servinexa/contracts";
import type { JsonApi } from "./api.js";

export class OperatorBillingApi {
  constructor(private readonly api: JsonApi) {}
  #root(operator: string) {
    return `/billing/operators/${encodeURIComponent(operator)}`;
  }
  list(operator: string, kind: OperatorBillingKind, offset = 0, limit = 50) {
    return this.api.request<{
      items: OperatorBillingRecord[];
      offset: number;
      limit: number;
    }>(
      `${this.#root(operator)}/records/${kind}?offset=${offset}&limit=${limit}`,
    );
  }
  tariff(operator: string, source: OperatorTariff) {
    return this.api.request<OperatorBillingRecord<OperatorTariff>>(
      this.#root(operator) + "/tariffs",
      source,
    );
  }
  period(operator: string, source: OperatorCostPeriod) {
    return this.api.request<OperatorBillingRecord<OperatorCostPeriod>>(
      this.#root(operator) + "/periods",
      source,
    );
  }
  usage(operator: string, source: OperatorCostUsage) {
    return this.api.request<OperatorBillingRecord<OperatorCostUsage>>(
      this.#root(operator) + "/usage",
      source,
    );
  }
  snapshot(operator: string, source: { id: string; period_id: string }) {
    return this.api.request<OperatorBillingRecord<OperatorCostSnapshot>>(
      this.#root(operator) + "/cost-snapshots",
      source,
    );
  }
  statement(operator: string, source: OperatorStatement) {
    return this.api.request<OperatorBillingRecord<OperatorStatement>>(
      this.#root(operator) + "/statements",
      source,
    );
  }
  reconcile(operator: string, source: OperatorReconciliationRequest) {
    return this.api.request<OperatorBillingRecord<OperatorReconciliation>>(
      this.#root(operator) + "/reconciliations",
      source,
    );
  }
  payment(operator: string, source: OperatorStatementPayment) {
    return this.api.request<OperatorBillingRecord<OperatorStatementPayment>>(
      this.#root(operator) + "/payments",
      source,
    );
  }
  balance(operator: string, statement: string) {
    return this.api.request<OperatorStatementBalance>(
      `${this.#root(operator)}/statements/${encodeURIComponent(statement)}/balance`,
    );
  }
}
