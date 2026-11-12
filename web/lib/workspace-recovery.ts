import {
  parseCapability,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { canvasDefinition } from "./canvas-editing";
import type { Identity } from "./menu";

const storageKey = "servinexa-studio-recovery";
const lifetime = 24 * 60 * 60 * 1000;
const maximumLength = 1_000_000;

interface WorkspaceRecovery {
  version: 1;
  savedAt: number;
  tenantId: string;
  actorId: string;
  applicationId: string;
  baseVersion: number;
  selected: string;
  title: string;
  generic: boolean;
  experience?: ExperienceDocument;
}

export function clearWorkspaceRecovery() {
  try {
    sessionStorage.removeItem(storageKey);
  } catch {
    // Browser storage can be disabled independently of authentication.
  }
}

export function saveWorkspaceRecovery(
  value: Omit<WorkspaceRecovery, "version" | "savedAt">,
): boolean {
  try {
    const source = JSON.stringify({
      ...value,
      version: 1,
      savedAt: Date.now(),
    });
    if (source.length > maximumLength) {
      clearWorkspaceRecovery();
      return false;
    }
    sessionStorage.setItem(storageKey, source);
    return true;
  } catch {
    clearWorkspaceRecovery();
    return false;
  }
}

export function readWorkspaceRecovery(
  identity: Identity,
): WorkspaceRecovery | null {
  try {
    const source = sessionStorage.getItem(storageKey);
    if (!source) return null;
    if (source.length > maximumLength) throw new Error("Recovery too large");
    const value: WorkspaceRecovery = JSON.parse(source);
    if (
      !value ||
      value.version !== 1 ||
      !Number.isFinite(value.savedAt) ||
      value.savedAt > Date.now() ||
      Date.now() - value.savedAt > lifetime ||
      typeof value.tenantId !== "string" ||
      typeof value.actorId !== "string" ||
      !value.actorId ||
      typeof value.applicationId !== "string" ||
      !/^[a-f0-9]{32}$/.test(value.applicationId) ||
      !Number.isSafeInteger(value.baseVersion) ||
      value.baseVersion < 0 ||
      typeof value.selected !== "string" ||
      typeof value.title !== "string" ||
      typeof value.generic !== "boolean"
    )
      throw new Error("Invalid recovery");
    if (
      value.tenantId !== identity.customer.id ||
      value.actorId !== identity.actor_id
    )
      return null;
    if (value.experience) {
      canvasDefinition(value.experience);
      const capabilities = parseJson(value.experience.capabilities);
      if (!Array.isArray(capabilities)) throw new Error("Invalid capabilities");
      capabilities.forEach(parseCapability);
      const { names, positions } = value.experience.canvas;
      if (
        !names ||
        typeof names !== "object" ||
        Array.isArray(names) ||
        !positions ||
        typeof positions !== "object" ||
        Array.isArray(positions) ||
        Object.values(names).some((name) => typeof name !== "string") ||
        Object.values(positions).some(
          (position) =>
            !position ||
            !Number.isFinite(position.x) ||
            !Number.isFinite(position.y),
        )
      )
        throw new Error("Invalid canvas");
    }
    return value;
  } catch {
    clearWorkspaceRecovery();
    return null;
  }
}
