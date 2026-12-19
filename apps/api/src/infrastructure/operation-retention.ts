import { parseJson } from "@servinexa/contracts";
import {
  retentionCompleted,
  retentionKnown,
  type RetentionInvocation,
} from "../application/runtime-retention-eligibility.js";
import { PrivateJournalValues } from "./private-invocation-journal.js";
import {
  retainedJournalFallback,
  retiredJournalCheckpoint,
} from "./non-retaining-journal.js";

export interface OperationRetentionAudit {
  id: string;
  application_id: string;
  document: string;
}

export function operationConversation(id: string): boolean {
  return /^operations\.[a-f0-9]{48}$/.test(id);
}

/** The immutable, indexed creation audit is the sole operation/app association. */
export function operationRetentionAssociation(
  audit: OperationRetentionAudit,
  conversation: { id: string; actor_id: string },
  application: string,
): boolean {
  try {
    const document = parseJson(audit.document) as Record<string, unknown>;
    return (
      operationConversation(conversation.id) &&
      audit.application_id === application &&
      audit.id === conversation.id.slice(11, 43) &&
      document.id === audit.id &&
      document.action === "operation.test.created" &&
      document.resource_id === conversation.id &&
      document.actor_id === conversation.actor_id
    );
  } catch {
    return false;
  }
}

/** Decrypt only for eligibility; callers retain encrypted rows for fingerprints. */
export class RetentionJournalEligibility {
  private readonly values: PrivateJournalValues | undefined;
  constructor(key?: Uint8Array) {
    this.values = key ? new PrivateJournalValues(key) : undefined;
  }
  completed(id: string, state: string): boolean {
    try {
      if (
        operationConversation(id) &&
        this.values &&
        retiredJournalCheckpoint(this.values, id, state)
      )
        return true;
      return retentionCompleted(
        operationConversation(id)
          ? retainedJournalFallback(this.values!, id, "state", state)
          : state,
      );
    } catch {
      return false;
    }
  }
  known(conversation: string, invocation: RetentionInvocation): boolean {
    try {
      return retentionKnown(
        operationConversation(conversation) && invocation.result !== null
          ? {
              ...invocation,
              result: retainedJournalFallback(
                this.values!,
                invocation.id,
                "result",
                invocation.result,
              ),
            }
          : invocation,
      );
    } catch {
      return false;
    }
  }
}
