"use client";

import { useLocale } from "../lib/i18n";
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  Textarea,
  useNotification,
} from "./ui";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Pause, Play, Save, Smartphone } from "lucide-react";
import { errorMessage, type JsonApi } from "../lib/api";
import type { Application, Identity } from "../lib/menu";
import TechnicalDetails from "./technical-details";
import ScopedAvailability from "./scoped-availability";
import type { ControlClient } from "@servinexa/api-client";
import ApplicationOffboarding from "./application-offboarding";

export default function AppSettings({
  api,
  app,
  identity,
  onUpdated,
  onDirty,
  onBusy,
  canonical = false,
  availabilityClient,
}: {
  api: JsonApi;
  app: Application;
  identity: Identity;
  onUpdated: (app: Application) => void;
  onDirty: (dirty: boolean) => void;
  onBusy: (busy: boolean) => void;
  canonical?: boolean;
  availabilityClient?: ControlClient;
}) {
  const { t: ui } = useLocale();
  const [name, setName] = useState(app.name);
  const [description, setDescription] = useState(app.description);
  const [busy, setBusy] = useState(false);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [error, setError] = useState("");
  const setNotice = useNotification();
  const callback = useRef(onDirty);
  callback.current = onDirty;
  const dirty = name !== app.name || description !== app.description;
  useEffect(() => {
    callback.current(dirty);
    return () => callback.current(false);
  }, [dirty]);
  const admin = identity.role === "admin" && !app.offboarding;
  async function patch(body: {
    name?: string;
    description?: string;
    status?: Application["status"];
  }) {
    if (!admin || busy) return;
    setBusy(true);
    onBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await api.request<Application>(
        `/apps/${encodeURIComponent(app.id)}`,
        body,
        "PATCH",
      );
      onUpdated(updated);
      if (!body.status) {
        setName(updated.name);
        setDescription(updated.description);
        callback.current(false);
      }
      setNotice(
        body.status
          ? `App ${updated.status}. Existing sessions continue; this status controls new real sessions.`
          : "App metadata saved. The shortcode and menu were not changed.",
      );
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <div className="app-settings-grid">
      <Card as="section" className="card">
        <div className="card-heading">
          <h2>
            <Smartphone size={19} /> {ui(" App identity")}
          </h2>
          <Badge className="pill">{identity.customer.name}</Badge>
        </div>
        {!admin && (
          <div className="read-only">
            {ui(
              canonical
                ? "Changing app metadata requires this workspace’s developer account."
                : "Changing app metadata or activation status requires this workspace’s developer account.",
            )}
          </div>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void patch({ name, description });
          }}
        >
          <fieldset disabled={!admin || busy || availabilityBusy}>
            <Label>
              {ui("App name")}
              <Input
                value={name}
                required
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            </Label>
            <Label>
              {ui("Description")}
              <Textarea
                rows={4}
                maxLength={1000}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Label>
            <Label>
              {ui("Assigned shortcode (immutable)")}
              <Input value={app.short_code} readOnly />
            </Label>
            <p className="muted small">
              {ui(
                "This globally unique digit string is assigned to the app. Renaming does not change its menu or telco provisioning. No shortcode reassignment is available.",
              )}
            </p>
            <Button
              className="primary"
              disabled={!admin || busy || !dirty || !name.trim()}
            >
              {busy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <Save size={16} />
              )}{" "}
              {ui(" Save app settings")}
            </Button>
          </fieldset>
        </form>
        {error && (
          <div className="inline-error" role="alert">
            {ui(error)}
          </div>
        )}
        {canonical && (
          <>
            <TechnicalDetails
              id={app.id}
              label={ui("App ID")}
              name={app.name}
              references={[
                {
                  id: app.customer_id,
                  label: ui("Customer ID"),
                  name: identity.customer.name,
                },
              ]}
            />
          </>
        )}
      </Card>
      {canonical && availabilityClient ? (
        <ScopedAvailability
          client={availabilityClient}
          app={app}
          admin={admin}
          disabled={busy}
          onBusy={(value) => {
            setAvailabilityBusy(value);
            onBusy(value);
          }}
          onUpdated={(result) =>
            onUpdated({
              ...app,
              status: app.published_version
                ? result.application_availability.state
                : "draft",
              availability: result.application_availability,
            })
          }
        />
      ) : (
        <Card as="section" className="card">
          <div className="card-heading">
            <h2>{ui("Session availability")}</h2>
            <span className={`app-status ${app.status}`}>{app.status}</span>
          </div>
          {!canonical && (
            <>
              <p className="muted">
                {app.status === "active"
                  ? ui("This app accepts new real sessions.")
                  : ui("This app refuses new real sessions.")}{" "}
                {ui(
                  " Existing sessions continue when an app is paused or draft.",
                )}
              </p>
              <MessageBar className="alert warning">
                {ui(
                  "Activation manages this app’s assigned code in the orchestration layer. It does not register or provision the code with a telco.",
                )}
              </MessageBar>
              <div className="status-actions">
                <Button
                  className="primary"
                  disabled={!admin || busy || app.status === "active"}
                  onClick={() => {
                    if (
                      window.confirm(
                        ui(
                          'Activate "{0}" ({1}) to accept new real sessions? This does not provision the telco code.',
                          { 0: app.name, 1: app.short_code },
                        ),
                      )
                    )
                      void patch({ status: "active" });
                  }}
                >
                  <Play size={16} /> {ui(" Activate app")}
                </Button>
                <Button
                  className="secondary"
                  disabled={!admin || busy || app.status === "paused"}
                  onClick={() => {
                    if (
                      window.confirm(
                        ui(
                          'Pause "{0}" ({1})? New real sessions will be refused; existing sessions continue.',
                          { 0: app.name, 1: app.short_code },
                        ),
                      )
                    )
                      void patch({ status: "paused" });
                  }}
                >
                  <Pause size={16} /> {ui(" Pause app")}
                </Button>
              </div>
            </>
          )}
          {canonical && (
            <MessageBar className="alert warning">
              {ui(
                "Availability controls are unavailable. Reload the workspace to try again.",
              )}
            </MessageBar>
          )}
          <dl className="details-list">
            <div>
              <dt>{ui("Published menu")}</dt>
              <dd>v{app.published_version}</dd>
            </div>
          </dl>
          <TechnicalDetails
            id={app.id}
            label={ui("App ID")}
            name={app.name}
            references={[
              {
                id: app.customer_id,
                label: ui("Customer ID"),
                name: identity.customer.name,
              },
            ]}
          />
        </Card>
      )}
      {canonical && availabilityClient && (
        <ApplicationOffboarding
          client={availabilityClient}
          app={app}
          admin={identity.role === "admin"}
          onUpdated={(updated) =>
            onUpdated({
              ...app,
              status: "unpublished",
              ...(updated.availability
                ? { availability: updated.availability }
                : {}),
              ...(updated.offboarding
                ? { offboarding: updated.offboarding }
                : {}),
            })
          }
        />
      )}
    </div>
  );
}
