"use client";

import { useId, useState, type ReactNode } from "react";
import { Tab, TabList } from "@fluentui/react-components";
import { Code2, MessageSquare } from "lucide-react";
import { useLocale } from "../lib/i18n";
import styles from "./applications-actions.module.css";

export default function ApplicationsActions({
  active,
  environment,
  apiActions,
  channels,
  status,
}: {
  active: boolean;
  environment: "sandbox" | "production";
  apiActions: ReactNode | ((visible: boolean) => ReactNode);
  channels?: ReactNode | ((visible: boolean) => ReactNode);
  status: ReactNode;
}) {
  const { t } = useLocale();
  const id = useId();
  const [section, setSection] = useState(
    environment === "production" && channels ? "channels" : "apis",
  );
  return (
    <section
      className={styles.workspace}
      hidden={!active}
      aria-label={t("Connections")}
    >
      {status}
      {channels && (
        <TabList
          className={styles.tabs}
          aria-label={t("Connection setup")}
          selectedValue={section}
          onTabSelect={(_, data) => {
            if (data.value === "apis" || data.value === "channels")
              setSection(data.value);
          }}
        >
          <Tab
            id={`${id}-apis-tab`}
            value="apis"
            icon={<Code2 aria-hidden="true" />}
            aria-controls={`${id}-apis`}
          >
            {t("API actions")}
          </Tab>
          <Tab
            id={`${id}-channels-tab`}
            value="channels"
            icon={<MessageSquare aria-hidden="true" />}
            aria-controls={`${id}-channels`}
          >
            {t(environment === "sandbox" ? "Channels & testing" : "Channels")}
          </Tab>
        </TabList>
      )}
      <div
        id={`${id}-apis`}
        role={channels ? "tabpanel" : undefined}
        aria-labelledby={channels ? `${id}-apis-tab` : undefined}
        hidden={!!channels && section !== "apis"}
        className={styles.content}
        tabIndex={channels ? 0 : undefined}
      >
        {typeof apiActions === "function"
          ? apiActions(active && (!channels || section === "apis"))
          : apiActions}
      </div>
      {channels && (
        <div
          id={`${id}-channels`}
          role="tabpanel"
          aria-labelledby={`${id}-channels-tab`}
          hidden={section !== "channels"}
          className={`${styles.content} ${styles.channels}`}
          tabIndex={0}
        >
          {typeof channels === "function"
            ? channels(active && section === "channels")
            : active
              ? channels
              : null}
        </div>
      )}
    </section>
  );
}
