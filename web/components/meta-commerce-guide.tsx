"use client";

import { useLocale } from "../lib/i18n";
import { StatusBadge } from "./ui";

export type MetaCommerceGuideStep =
  | "connected"
  | "reviewed"
  | "workflow"
  | "catalog"
  | "cart"
  | "saved"
  | "activated";

type StepState = "done" | "todo" | "waiting";

const steps: {
  key: MetaCommerceGuideStep;
  title: string;
  todo: string;
  waiting?: string;
  /** Badge for the waiting state when it is not specifically a review wait. */
  waitingLabel?: string;
}[] = [
  {
    key: "connected",
    title: "Connect your Meta business and number",
    todo: "Use Connect with Meta and choose your existing business and WhatsApp number in Meta's window. No tokens or IDs are needed.",
  },
  {
    key: "reviewed",
    title: "Servinexa connection review",
    todo: "A Servinexa Operator reviews the connection and its route before commerce setup.",
    // Not-ready can mean expired authorization or a disabled route, not only
    // a pending review, so the guidance stays neutral.
    waiting:
      "This connection is not ready for commerce. Its Meta authorization may have expired or been revoked, or its route may still need review: reconnect with Meta, or ask a Servinexa Operator to review the connection and its route.",
    waitingLabel: "Not ready",
  },
  {
    key: "workflow",
    title: "Publish a workflow and save it as the WhatsApp candidate",
    todo: "Create a Sandbox app from the WhatsApp shop starter and review its business details. Promote it to a separate Production app, publish it there, and save that publication as this number's WhatsApp candidate in this Production app.",
  },
  {
    key: "catalog",
    title: "Find your connected Meta catalog",
    todo: "Ask Meta which catalog is connected to this WhatsApp account. Products and prices stay in Meta Commerce Manager. In Meta, also make sure the catalog is visible and the cart is enabled for this number; Servinexa cannot check or change those settings here.",
  },
  {
    key: "cart",
    title: "Choose whether to collect sent carts",
    todo: "Catalog-only setup does not record sent carts. If shoppers will send carts, as the WhatsApp shop starter asks, enable Collect submitted-cart requests before saving.",
  },
  {
    key: "saved",
    title: "Save the commerce setup as a draft",
    todo: "Saving records a proposal for review. It does not activate anything or contact Meta.",
  },
  {
    key: "activated",
    title: "Request separate activation",
    todo: "After saving, request activation. A Servinexa Operator approves the exact setup and workflow separately.",
    waiting:
      "Ask a Servinexa Operator to review this exact setup and workflow. Check the current Production activation status on this page; this checklist does not confirm activation.",
  },
];

const stateLabels: Record<StepState, string> = {
  done: "Done",
  todo: "To do",
  waiting: "Waiting for review",
};

/**
 * Guided presentation of the existing onboarding, proposal and approval gates.
 * It derives every state from server views; it never performs or implies an
 * action, test, publication or activation by itself.
 */
export default function MetaCommerceGuide({
  done,
  waiting = [],
}: {
  done: readonly MetaCommerceGuideStep[];
  waiting?: readonly MetaCommerceGuideStep[];
}) {
  const { t } = useLocale();
  return (
    <section aria-label={t("WhatsApp shop setup steps")}>
      <h5>{t("WhatsApp shop setup steps")}</h5>
      <ol className="commerce-guide">
        {steps.map((step) => {
          const state: StepState = done.includes(step.key)
            ? "done"
            : waiting.includes(step.key) && step.waiting
              ? "waiting"
              : "todo";
          return (
            <li key={step.key}>
              <strong>{t(step.title)}</strong>{" "}
              <StatusBadge
                status={
                  state === "done"
                    ? "approved"
                    : state === "waiting"
                      ? "pending"
                      : "draft"
                }
              >
                {t(
                  state === "waiting" && step.waitingLabel
                    ? step.waitingLabel
                    : stateLabels[state],
                )}
              </StatusBadge>
              {state !== "done" && (
                <p>{t(state === "waiting" ? step.waiting! : step.todo)}</p>
              )}
            </li>
          );
        })}
      </ol>
      <p>
        {t(
          "After activation, test with your own number in real WhatsApp before sharing it. Seller order decisions, shopper status messages and payments are not available in this setup yet.",
        )}
      </p>
    </section>
  );
}
