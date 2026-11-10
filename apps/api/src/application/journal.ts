export type InvocationStatus =
  | "awaiting_authorization"
  | "awaiting_confirmation"
  | "ready"
  | "claimed"
  | "succeeded"
  | "failed"
  | "unknown";

export interface ConversationRow {
  id: string;
  tenant_id: string;
  actor_id: string;
  execution_id: string;
  definition: string;
  definition_digest: string;
  capabilities: string;
  state: string;
  revision: number;
  created_at: number;
  updated_at: number;
}
export interface InvocationRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  idempotency_key: string;
  request: string;
  request_digest: string;
  status: InvocationStatus;
  attempts: number;
  claim_digest: string | null;
  dispatch_started_at: number | null;
  integration_digest: string | null;
  claimed_by: string | null;
  lease_until: number | null;
  confirmation_id: string | null;
  authorized_by: string | null;
  authorized_at: number | null;
  result: string | null;
  result_digest: string | null;
  receipts: string;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}
export interface ConfirmationRow {
  id: string;
  invocation_id: string;
  tenant_id: string;
  actor_id: string;
  request_digest: string;
  created_at: number;
  expires_at: number;
  consumed_at: number | null;
}
export interface TurnRow {
  conversation_id: string;
  id: string;
  actor_id: string;
  input_digest: string;
  outcome: string;
  revision: number;
  created_at: number;
}
export type InvocationInsert = Pick<
  InvocationRow,
  | "id"
  | "tenant_id"
  | "conversation_id"
  | "idempotency_key"
  | "request"
  | "request_digest"
  | "status"
  | "attempts"
  | "receipts"
  | "created_at"
  | "updated_at"
>;
export type InvocationPatch = Partial<
  Omit<
    InvocationRow,
    "id" | "tenant_id" | "conversation_id" | "idempotency_key" | "created_at"
  >
>;

export interface JournalTransaction {
  conversationExists(id: string): Promise<boolean>;
  loadConversation(
    id: string,
    tenant: string,
  ): Promise<ConversationRow | undefined>;
  insertConversation(row: ConversationRow): Promise<void>;
  saveConversation(
    id: string,
    revision: number,
    state: string,
    now: number,
  ): Promise<boolean>;
  findInvocation(id: string): Promise<InvocationRow | undefined>;
  loadInvocation(
    id: string,
    conversation: string,
    tenant: string,
  ): Promise<InvocationRow | undefined>;
  insertInvocation(row: InvocationInsert): Promise<void>;
  updateInvocation(id: string, patch: InvocationPatch): Promise<void>;
  insertConfirmation(row: Omit<ConfirmationRow, "consumed_at">): Promise<void>;
  loadConfirmation(
    id: string,
    invocation: string,
    tenant: string,
    actor: string,
  ): Promise<ConfirmationRow | undefined>;
  consumeConfirmation(id: string, now: number): Promise<void>;
  loadTurn(conversation: string, id: string): Promise<TurnRow | undefined>;
  insertTurn(row: TurnRow): Promise<void>;
  expiredInvocations(
    conversation: string,
    now: number,
  ): Promise<InvocationRow[]>;
}
export interface InvocationJournal {
  transaction<T>(
    lockKey: string,
    work: (tx: JournalTransaction) => Promise<T>,
  ): Promise<T>;
}
