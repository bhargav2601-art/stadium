"use client";

import { useMemo, useState } from "react";
import { Badge, Card } from "@/components/ui/primitives";
import { formatWhen } from "@/lib/format";

type AuditLogEntry = {
  id: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entity: string;
  entityId: string;
  ipAddress: string | null;
  metadata: string;
  beforeState: string | null;
  afterState: string | null;
  createdAt: string;
};

export function AuditLogsClient({ logs }: { logs: AuditLogEntry[] }) {
  const [search, setSearch] = useState("");
  const [entityFilter, setEntityFilter] = useState("ALL");

  const entities = useMemo(() => [...new Set(logs.map((l) => l.entity))].sort(), [logs]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (entityFilter !== "ALL" && l.entity !== entityFilter) return false;
      if (!q) return true;
      return (
        l.actorName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.entity.toLowerCase().includes(q) ||
        l.entityId.toLowerCase().includes(q)
      );
    });
  }, [logs, search, entityFilter]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-white p-4">
        <input
          type="search"
          aria-label="Filter audit logs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search actor, action, entity, or ID..."
          className="min-w-[220px] flex-1 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
        />
        <select
          aria-label="Filter entity"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-medium text-slate-700"
        >
          <option value="ALL">All Entities</option>
          {entities.map((ent) => (
            <option key={ent} value={ent}>
              {ent}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-3">
        {visible.map((l) => (
          <Card key={l.id} className="space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="navy">{l.action}</Badge>
                <Badge tone="slate">
                  {l.entity} · {l.entityId}
                </Badge>
                <span className="font-semibold text-[var(--navy-900)]">
                  {l.actorName} ({l.actorRole})
                </span>
              </div>
              <span className="text-slate-500">
                {l.ipAddress ? `IP ${l.ipAddress} · ` : ""}
                {formatWhen(l.createdAt)}
              </span>
            </div>

            {l.beforeState || l.afterState ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {l.beforeState ? (
                  <pre className="overflow-x-auto rounded-lg bg-rose-50 p-2 text-[11px] text-rose-900">
                    Before: {l.beforeState}
                  </pre>
                ) : null}
                {l.afterState ? (
                  <pre className="overflow-x-auto rounded-lg bg-emerald-50 p-2 text-[11px] text-emerald-900">
                    After: {l.afterState}
                  </pre>
                ) : null}
              </div>
            ) : (
              <p className="font-mono text-[11px] text-slate-600">Details: {l.metadata}</p>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
