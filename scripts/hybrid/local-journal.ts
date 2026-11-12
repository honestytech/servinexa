import { canonicalJson } from "@servinexa/contracts";
import type {
  InvocationJournal,
  JournalTransaction,
  ConversationRow,
  InvocationRow,
  ConfirmationRow,
  TurnRow,
} from "../../apps/api/src/application/journal.js";

export type LocalJournalState = {
  conversations: Record<string, ConversationRow>;
  invocations: Record<string, InvocationRow>;
  confirmations: Record<string, ConfirmationRow>;
  turns: Record<string, TurnRow>;
  reconciliations?: Record<
    string,
    {
      approvalDigest: string;
      resultDigest: string;
      evidenceDigest: string;
      operatorId: string;
      reconcilerId: string;
      expectedRevision: number;
      revision: number;
      acceptedAt: number;
    }
  >;
  legalHold?: boolean;
  retention?: {
    approvalDigest: string;
    marketId: string;
    purgedAt: number;
    journalDigest: string;
    conversations: Record<string, number>;
    invocations: Record<
      string,
      {
        requestDigest: string;
        resultDigest: string | null;
        idempotencyKey: string;
      }
    >;
  };
};
export const emptyLocalJournal = (): LocalJournalState => ({
  conversations: {},
  invocations: {},
  confirmations: {},
  turns: {},
});

/** The runner's owner-private fsync/rename lock serializes these canonical transactions. */
export class LocalInvocationJournal implements InvocationJournal {
  readonly #read: () => LocalJournalState;
  readonly #commit: (state: LocalJournalState) => void;
  constructor(
    read: () => LocalJournalState,
    commit: (state: LocalJournalState) => void,
  ) {
    this.#read = read;
    this.#commit = commit;
  }
  async transaction<T>(
    _lock: string,
    work: (tx: JournalTransaction) => Promise<T>,
  ): Promise<T> {
    const state = structuredClone(this.#read());
    if (state.retention)
      throw new Error("Terminal journal compacted; replay refused");
    const unique = <T>(map: Record<string, T>, key: string, value: T) => {
      if (Object.hasOwn(map, key)) throw new Error("Local journal conflict");
      map[key] = structuredClone(value);
    };
    const tx: JournalTransaction = {
      conversationExists: async (id) => Object.hasOwn(state.conversations, id),
      loadConversation: async (id, tenant) =>
        state.conversations[id]?.tenant_id === tenant
          ? state.conversations[id]
          : undefined,
      insertConversation: async (row) =>
        unique(state.conversations, row.id, row),
      saveConversation: async (id, revision, value, now) => {
        const row = state.conversations[id];
        if (!row || row.revision !== revision) return false;
        Object.assign(row, {
          state: value,
          revision: revision + 1,
          updated_at: now,
        });
        return true;
      },
      findInvocation: async (id) => state.invocations[id],
      loadInvocation: async (id, cid, tenant) => {
        const row = state.invocations[id];
        return row?.conversation_id === cid && row.tenant_id === tenant
          ? row
          : undefined;
      },
      insertInvocation: async (row) =>
        unique(state.invocations, row.id, {
          ...row,
          claim_digest: null,
          dispatch_started_at: null,
          integration_digest: null,
          claimed_by: null,
          lease_until: null,
          confirmation_id: null,
          authorized_by: null,
          authorized_at: null,
          result: null,
          result_digest: null,
          last_error: null,
        }),
      updateInvocation: async (id, patch) => {
        if (!state.invocations[id]) throw new Error("Missing local invocation");
        Object.assign(state.invocations[id], patch);
      },
      insertConfirmation: async (row) =>
        unique(state.confirmations, row.id, { ...row, consumed_at: null }),
      loadConfirmation: async (id, invocation, tenant, actor) => {
        const row = state.confirmations[id];
        return row?.invocation_id === invocation &&
          row.tenant_id === tenant &&
          row.actor_id === actor
          ? row
          : undefined;
      },
      consumeConfirmation: async (id, now) => {
        const row = state.confirmations[id];
        if (!row || row.consumed_at !== null)
          throw new Error("Local confirmation conflict");
        row.consumed_at = now;
      },
      loadTurn: async (cid, id) => state.turns[canonicalJson([cid, id])],
      insertTurn: async (row) =>
        unique(state.turns, canonicalJson([row.conversation_id, row.id]), row),
      expiredInvocations: async (cid, now) =>
        Object.values(state.invocations).filter(
          (row) =>
            row.conversation_id === cid &&
            row.status === "claimed" &&
            row.lease_until !== null &&
            row.lease_until <= now,
        ),
    };
    const result = await work(tx);
    if (
      Object.keys(state.invocations).length > 1024 ||
      Object.keys(state.turns).length > 2048
    )
      throw new Error("Local canonical journal capacity reached");
    this.#commit(state);
    return structuredClone(result);
  }
}
