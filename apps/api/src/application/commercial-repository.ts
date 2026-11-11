import type { CommercialProfileChange } from "@servinexa/contracts";

export type CommercialRecordKind =
  "profile" | "offer" | "acceptance" | "activation" | "completion" | "audit";
export interface CommercialHead {
  revision: number;
  profile_revision: number | null;
  pending_id: string | null;
  current_id: string | null;
}
export interface CommercialRecord<T = unknown> {
  id: string;
  actor_id: string;
  created_at: number;
  data: T;
}
export interface StoredCommercialProfile {
  public: Omit<CommercialProfileChange, "source_ref" | "private_business_note">;
  source_ref?: string;
  private_business_note?: string;
}
export interface CommercialReader {
  head(): Promise<CommercialHead>;
  get<T>(
    kind: CommercialRecordKind,
    id: string,
  ): Promise<CommercialRecord<T> | null>;
  list<T>(
    kind: CommercialRecordKind,
    offset: number,
    limit: number,
  ): Promise<CommercialRecord<T>[]>;
}
export interface CommercialTransaction extends CommercialReader {
  append(kind: CommercialRecordKind, record: CommercialRecord): Promise<void>;
  setHead(head: CommercialHead): Promise<void>;
}
export interface CommercialRepository {
  read<T>(
    tenant: string,
    work: (reader: CommercialReader) => Promise<T>,
  ): Promise<T>;
  transaction<T>(
    tenant: string,
    work: (tx: CommercialTransaction) => Promise<T>,
  ): Promise<T>;
}
export const initialCommercialHead = (): CommercialHead => ({
  revision: 0,
  profile_revision: null,
  pending_id: null,
  current_id: null,
});
