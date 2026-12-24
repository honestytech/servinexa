import {
  applicationEnvironment,
  type StudioApplication,
} from "@servinexa/contracts";
import type { PoolClient } from "pg";
import { availabilityOf } from "../application/application-lifecycle.js";

export async function activePaymentApplication(
  client: PoolClient,
  tenant: string,
  application: string,
) {
  const row = (
    await client.query(
      "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
      [tenant, application],
    )
  ).rows[0];
  if (!row) return false;
  const document = JSON.parse(row.document) as StudioApplication;
  return (
    applicationEnvironment(document) === "sandbox" &&
    document.status !== "archived" &&
    availabilityOf(document).state === "active"
  );
}
