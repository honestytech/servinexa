export interface RuntimeRetentionApproval {
  reference: string;
  approvedBy: string;
  approvedAt: number;
  expiresAt: number;
}

export interface RuntimeRetentionMarket {
  marketId: string;
  retentionSeconds: number;
  legalHold: boolean;
  approval: RuntimeRetentionApproval;
  assignments: readonly {
    tenantId: string;
    applicationId: string;
    environment: "sandbox" | "production";
    legalHold: boolean;
  }[];
}

export interface RuntimeRetentionCatalog {
  enabled: true;
  batchSize: number;
  rowBudget: number;
  tombstoneCapacity: number;
  markets: readonly RuntimeRetentionMarket[];
}

export interface RuntimeRetentionResult {
  examined: number;
  purged: number;
  deletedRows: number;
  replayFences: number;
  capacityReached: boolean;
}

/** One bounded maintenance pass; never a timer or startup migration. */
export interface RuntimeRetentionMaintainer {
  purge(): Promise<RuntimeRetentionResult>;
}
