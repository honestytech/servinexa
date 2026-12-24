import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type {
  ConversationRow,
  InvocationInsert,
  InvocationRow,
  InvocationJournal,
  JournalTransaction,
} from "../application/journal.js";

export interface JournalValueProtection {
  seal(id: string, field: string, value: string): string;
  open(id: string, field: string, value: string): string;
  conversation?(row: ConversationRow): void;
  invocation?(row: InvocationRow | InvocationInsert): void;
}

/** Authenticated values remain bound to their journal identity and field. */
export class PrivateJournalValues {
  readonly #key: Buffer;
  constructor(key: Uint8Array) {
    if (key.length < 32) throw new Error("Independent journal key required");
    this.#key = Buffer.from(
      hkdfSync(
        "sha256",
        key,
        Buffer.alloc(0),
        "servinexa.operation-journal.v1",
        32,
      ),
    );
  }
  seal(id: string, field: string, value: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([id, field])));
    const bytes = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return [
      "private1",
      iv.toString("base64url"),
      cipher.getAuthTag().toString("base64url"),
      bytes.toString("base64url"),
    ].join(".");
  }
  open(id: string, field: string, value: string): string {
    const [version, iv, tag, body, extra] = value.split(".");
    if (version !== "private1" || !iv || !tag || !body || extra !== undefined)
      throw new Error("Private journal integrity failure");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.#key,
      Buffer.from(iv, "base64url"),
    );
    cipher.setAAD(Buffer.from(JSON.stringify([id, field])));
    cipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      cipher.update(Buffer.from(body, "base64url")),
      cipher.final(),
    ]).toString("utf8");
  }
}

/** Encrypts recoverable private values without changing journal fencing or indexes. */
export class PrivateInvocationJournal implements InvocationJournal {
  readonly #values: JournalValueProtection;
  constructor(
    private readonly journal: InvocationJournal,
    key: Uint8Array,
    protection?: JournalValueProtection,
  ) {
    this.#values = protection ?? new PrivateJournalValues(key);
  }
  transaction<T>(
    lock: string,
    work: (tx: JournalTransaction) => Promise<T>,
  ): Promise<T> {
    return this.journal.transaction(lock, async (tx) => {
      const invocation = <
        T extends { id: string; request: string; result: string | null },
      >(
        row: T | undefined,
      ): T | undefined =>
        row &&
        (this.#values.invocation?.(row as T & InvocationRow),
        {
          ...row,
          request: this.#values.open(row.id, "request", row.request),
          result:
            row.result === null
              ? null
              : this.#values.open(row.id, "result", row.result),
        });
      return work({
        conversationExists: (id) => tx.conversationExists(id),
        loadConversation: async (id, tenant) => {
          const row = await tx.loadConversation(id, tenant);
          if (row) this.#values.conversation?.(row);
          return (
            row && { ...row, state: this.#values.open(id, "state", row.state) }
          );
        },
        insertConversation: (row) => {
          this.#values.conversation?.(row);
          return tx.insertConversation({
            ...row,
            state: this.#values.seal(row.id, "state", row.state),
          });
        },
        saveConversation: (id, revision, state, now) =>
          tx.saveConversation(
            id,
            revision,
            this.#values.seal(id, "state", state),
            now,
          ),
        findInvocation: async (id) => invocation(await tx.findInvocation(id)),
        loadInvocation: async (id, conversation, tenant) =>
          invocation(await tx.loadInvocation(id, conversation, tenant)),
        insertInvocation: (row) => {
          this.#values.invocation?.(row);
          return tx.insertInvocation({
            ...row,
            request: this.#values.seal(row.id, "request", row.request),
          });
        },
        updateInvocation: (id, patch) =>
          tx.updateInvocation(id, {
            ...patch,
            ...(patch.request === undefined
              ? {}
              : { request: this.#values.seal(id, "request", patch.request) }),
            ...(patch.result === undefined || patch.result === null
              ? {}
              : { result: this.#values.seal(id, "result", patch.result) }),
          }),
        insertConfirmation: (row) => tx.insertConfirmation(row),
        loadConfirmation: (id, invocation, tenant, actor) =>
          tx.loadConfirmation(id, invocation, tenant, actor),
        consumeConfirmation: (id, now) => tx.consumeConfirmation(id, now),
        loadTurn: async (conversation, id) => {
          const row = await tx.loadTurn(conversation, id);
          return (
            row && {
              ...row,
              outcome: this.#values.open(
                conversation + ":" + id,
                "turn",
                row.outcome,
              ),
            }
          );
        },
        insertTurn: (row) =>
          tx.insertTurn({
            ...row,
            outcome: this.#values.seal(
              row.conversation_id + ":" + row.id,
              "turn",
              row.outcome,
            ),
          }),
        expiredInvocations: async (conversation, now) =>
          (await tx.expiredInvocations(conversation, now)).map((row) =>
            invocation(row)!,
          ),
      });
    });
  }
}
