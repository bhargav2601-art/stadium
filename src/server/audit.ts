import { prisma, type Tx } from "@/lib/db";
import type { Prisma } from "../../generated/prisma/client";

const SENSITIVE_KEY_PATTERN = /(password|token|secret|signature|hash|credential|webhook|database_url|direct_url)/i;

/** Recursively redacts credential/token fields before writing audit metadata or diffs. */
export function sanitizeAuditValue(value: unknown, depth = 0): Prisma.InputJsonValue {
  if (value === null || value === undefined) return {};
  if (depth > 5) return "[TRUNCATED]";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeAuditValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, Prisma.InputJsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      out[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : sanitizeAuditValue(entry, depth + 1);
    }
    return out;
  }
  return String(value);
}

export async function audit(
  actorId: string,
  action: string,
  entity: string,
  entityId: string,
  metadata: Prisma.InputJsonValue = {},
  options?: {
    beforeState?: unknown;
    afterState?: unknown;
    ipAddress?: string | null;
    db?: Tx | typeof prisma;
  },
) {
  const client = options?.db ?? prisma;
  await client.adminAuditLog.create({
    data: {
      actorId,
      action,
      entity,
      entityId,
      metadata: sanitizeAuditValue(metadata),
      ...(options?.beforeState !== undefined ? { beforeState: sanitizeAuditValue(options.beforeState) } : {}),
      ...(options?.afterState !== undefined ? { afterState: sanitizeAuditValue(options.afterState) } : {}),
      ...(options?.ipAddress ? { ipAddress: options.ipAddress.slice(0, 64) } : {}),
    },
  });
}
