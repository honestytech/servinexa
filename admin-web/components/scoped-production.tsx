"use client";

import { useEffect, useMemo, useState } from "react";
import { ScopedProductionClient, type JsonApi } from "@servinexa/api-client";
import type { ProductionWorkspaceSuspension } from "@servinexa/contracts";
import { useLocale } from "../../web/lib/i18n";
import {
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  Textarea,
} from "../../web/components/ui";
import ScopedProductionGrants from "../../web/components/scoped-production-grants";
import GlobalProductionPolicy, {
  type ApprovedMarketProfile,
} from "./global-production-policy";
import WorkspaceMarketQualificationPanel from "./workspace-market-qualification";
import styles from "../../web/components/scoped-production.module.css";

function WorkspaceSuspension({
  api,
  tenant,
}: {
  api: JsonApi;
  tenant: string;
}) {
  const { t } = useLocale();
  const client = useMemo(() => new ScopedProductionClient(api), [api]);
  const [record, setRecord] = useState<ProductionWorkspaceSuspension | null>(
    null,
  );
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoaded(false);
    setRecord(null);
    setError(false);
    void client
      .suspension(tenant)
      .then(({ suspension }) => {
        if (active) {
          setRecord(suspension);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [client, tenant, revision]);
  async function change(state: "active" | "suspended") {
    if (
      !window.confirm(
        t(
          state === "suspended"
            ? "Suspend all Production execution for this workspace independently of publication grants?"
            : "Lift workspace suspension? Existing grants and all other eligibility checks still apply; nothing is automatically activated.",
        ),
      )
    )
      return;
    setBusy(true);
    setError(false);
    try {
      await client.setSuspension(tenant, {
        expected_revision: record?.revision ?? 0,
        state,
        reason: reason.trim(),
      });
      setReason("");
      setRevision((value) => value + 1);
    } catch {
      setError(true);
      setLoaded(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card as="section" className={`card ${styles.panel}`}>
      <h3>{t("Independent workspace suspension")}</h3>
      <p>
        {t(
          "Suspension blocks scoped and legacy Production admission without replacing publication grants. Lifting it does not grant activation.",
        )}
      </p>
      {error && (
        <MessageBar intent="warning">
          {t(
            "Workspace suspension is unconfirmed. Refresh before another decision.",
          )}
        </MessageBar>
      )}
      {loaded && (
        <p role="status">
          {t(
            record?.state === "suspended"
              ? "Workspace Production suspended"
              : "No independent workspace suspension recorded",
          )}
        </p>
      )}
      <Button
        disabled={busy}
        className="secondary"
        onClick={() => setRevision((value) => value + 1)}
      >
        {t("Refresh workspace suspension")}
      </Button>
      <Label>
        {t("Suspension reason")}
        <Textarea
          value={reason}
          maxLength={1000}
          disabled={busy}
          onChange={(event) => setReason(event.target.value)}
        />
      </Label>
      <Button
        disabled={
          busy || !loaded || !reason.trim() || record?.state === "suspended"
        }
        onClick={() => void change("suspended")}
      >
        {t("Suspend workspace Production")}
      </Button>
      <Button
        disabled={
          busy || !loaded || !reason.trim() || record?.state !== "suspended"
        }
        className="secondary"
        onClick={() => void change("active")}
      >
        {t("Lift workspace suspension")}
      </Button>
    </Card>
  );
}

export default function ScopedProduction({
  api,
  tenant,
}: {
  api: JsonApi;
  tenant: string;
}) {
  const { t } = useLocale();
  const [profiles, setProfiles] = useState<ApprovedMarketProfile[]>([]);
  const [failed, setFailed] = useState(false);
  const [appInput, setAppInput] = useState("");
  const [app, setApp] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setProfiles([]);
    setFailed(false);
    void api
      .request<{ items: ApprovedMarketProfile[] }>(
        "/operator/production-market-profiles",
      )
      .then(({ items }) => {
        if (active) setProfiles(items);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, revision]);
  return (
    <>
      <Card as="section" className={`card ${styles.panel}`}>
        <h2>{t("Independent Production decisions")}</h2>
        <p>
          {t(
            "Global policy, workspace qualification, publication grants and workspace suspension are separate decisions. None replaces provider approval.",
          )}
        </p>
        {failed && (
          <MessageBar intent="error">
            {t(
              "Approved market profiles are unavailable. No qualification or rule approval is assumed.",
            )}
          </MessageBar>
        )}
        <Button
          className="secondary"
          onClick={() => setRevision((value) => value + 1)}
        >
          {t("Refresh approved market profiles")}
        </Button>
      </Card>
      <GlobalProductionPolicy api={api} profiles={profiles} />
      <WorkspaceMarketQualificationPanel
        key={tenant}
        api={api}
        tenant={tenant}
        profiles={profiles}
      />
      <WorkspaceSuspension
        key={"suspension." + tenant}
        api={api}
        tenant={tenant}
      />
      <Card as="section" className={`card ${styles.panel}`}>
        <h3>{t("Find publication grants")}</h3>
        <p>
          {t(
            "Use an existing app reference from Technical details in Studio. This does not create an app or change any other publication.",
          )}
        </p>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setApp(appInput.trim());
          }}
        >
          <Label>
            {t("Existing app ID")}
            <Input
              value={appInput}
              required
              maxLength={128}
              pattern="[A-Za-z0-9][A-Za-z0-9_.:\\-]{0,127}"
              onChange={(event) => setAppInput(event.target.value)}
            />
          </Label>
          <Button type="submit">{t("Load app publication grants")}</Button>
        </form>
      </Card>
      {app && (
        <ScopedProductionGrants
          key={`${tenant}.${app}`}
          api={api}
          tenant={tenant}
          app={app}
          operator
        />
      )}
    </>
  );
}
