"use client";

import { useEffect, useMemo, useState } from "react";
import { BillingApi, type JsonApi } from "@servinexa/api-client";
import type {
  BillingRecord,
  BillingStatus,
  CommercialPlan,
} from "@servinexa/contracts";

export type CommercialRecordKind = "usage" | "invoice" | "adjustment" | "invoice_snapshot";
interface Snapshot {
  configured: boolean;
  status?: BillingStatus;
  plan?: CommercialPlan;
  records: BillingRecord[];
}

export function useBillingRecords(api: JsonApi, tenant: string) {
  const billing = useMemo(() => new BillingApi(api), [api]);
  const [kind, setKind] = useState<CommercialRecordKind>("invoice");
  const [offset, setOffset] = useState(0);
  const [revision, refresh] = useState(0);
  const [state, setState] = useState<{
    key: string;
    api: JsonApi;
    value?: Snapshot;
    error?: boolean;
  }>();
  const key = `${tenant}:${kind}:${offset}:${revision}`;
  const current = state?.key === key && state.api === api ? state : undefined;
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const config = await api.request<{
          configured: boolean;
          collection_enabled: false;
        }>("/billing/config");
        let value: Snapshot = { configured: config.configured, records: [] };
        if (config.configured) {
          const [status, page] = await Promise.all([
            billing.status(tenant),
            billing.list(tenant, kind, offset, 10),
          ]);
          const plan = status.entitlement
            ? ((
                await billing.get(
                  tenant,
                  "plan",
                  status.entitlement.period.plan_id,
                )
              ).data as CommercialPlan)
            : undefined;
          value = { configured: true, status, plan, records: page.items };
        }
        if (active) setState({ key, api, value });
      } catch {
        if (active) setState({ key, api, error: true });
      }
    })();
    return () => {
      active = false;
    };
  }, [api, billing, key, tenant, kind, offset]);
  return {
    current,
    kind,
    offset,
    refresh: () => refresh((value) => value + 1),
    selectKind: (next: CommercialRecordKind) => {
      setKind(next);
      setOffset(0);
    },
    previous: () => setOffset((value) => Math.max(0, value - 10)),
    next: () => setOffset((value) => value + 10),
  };
}
