"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommercialOnboardingApi, type JsonApi } from "@servinexa/api-client";
import type { CommercialOnboardingStatus } from "@servinexa/contracts";

export function useCommercialOnboarding(api: JsonApi, tenant: string) {
  const [offset, setOffset] = useState(0);
  const client = useMemo(() => new CommercialOnboardingApi(api), [api]);
  const scope = useMemo(() => ({ api, tenant, offset }), [api, tenant, offset]);
  const live = useRef(scope);
  live.current = scope;
  const mounted = useRef(false);
  const working = useRef<typeof scope | null>(null);
  const [snapshot, setSnapshot] = useState<{
    scope: typeof scope;
    value: CommercialOnboardingStatus;
  } | null>(null);
  const [configuration, setConfiguration] = useState<{
    scope: typeof scope;
    configured: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const refresh = useCallback(async () => {
    if (mounted.current && live.current === scope) {
      setSnapshot(null);
      setConfiguration(null);
      setError(false);
    }
    const config: unknown = await client.configuration();
    if (!mounted.current || live.current !== scope) return;
    if (
      !config ||
      typeof config !== "object" ||
      Array.isArray(config) ||
      Object.keys(config).length !== 2 ||
      !("configured" in config) ||
      typeof config.configured !== "boolean" ||
      !("collection_enabled" in config) ||
      config.collection_enabled !== false
    )
      throw new Error("INVALID_COMMERCIAL_CONFIGURATION");
    setConfiguration({ scope, configured: config.configured });
    if (!config.configured) return false;
    const value = await client.status(tenant, offset);
    if (mounted.current && live.current === scope)
      setSnapshot({ scope, value });
    return true;
  }, [client, tenant, offset, scope]);
  const configured =
    configuration?.scope === scope ? configuration.configured : null;
  const run = async (
    operation: () => Promise<unknown>,
    requireConfigured = true,
  ) => {
    if (
      !mounted.current ||
      live.current !== scope ||
      working.current === scope ||
      (requireConfigured && configured !== true)
    )
      return;
    working.current = scope;
    setBusy(true);
    setError(false);
    try {
      await operation();
      if (operation !== refresh) await refresh();
    } catch {
      if (mounted.current && live.current === scope) {
        // A failed response can follow a committed finance operation. Refresh
        // authoritative pending/completed state rather than assume rollback.
        let disabled = false;
        try {
          disabled = (await refresh()) === false;
        } catch {}
        if (mounted.current && live.current === scope && !disabled)
          setError(true);
      }
    } finally {
      if (working.current === scope) working.current = null;
      if (mounted.current && live.current === scope) setBusy(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    setSnapshot(null);
    setConfiguration(null);
    setError(false);
    setBusy(false);
    working.current = null;
    void refresh().catch(() => {
      if (mounted.current && live.current === scope) setError(true);
    });
    return () => {
      mounted.current = false;
    };
  }, [refresh, scope]);
  return {
    client,
    configured,
    status: snapshot?.scope === scope ? snapshot.value : null,
    busy,
    error,
    run,
    refresh,
    offset,
    previous: () => setOffset((value) => Math.max(0, value - 20)),
    next: () => setOffset((value) => value + 20),
  };
}
