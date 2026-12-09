"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertBanner, Badge, Card, StatusPill } from "@/components/ui/primitives";
import { formatDay } from "@/lib/format";

type GameAdminRow = {
  id: string;
  sport: string;
  gameType: string;
  joinMode: string;
  status: string;
  date: string;
  period: string;
  startTime: string | null;
  maxPlayers: number;
  hasRoomPin: boolean;
  organizerName: string;
  confirmedPlayers: Array<{ id: string; name: string }>;
  pendingRequests: Array<{ id: string; name: string }>;
  waitlistCount: number;
};

export function GamesAdminClient({ games }: { games: GameAdminRow[] }) {
  const router = useRouter();
  const [filter, setFilter] = useState("ALL");
  const [revealedPins, setRevealedPins] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const visible = useMemo(() => {
    return games.filter((g) => {
      if (filter === "ACTIVE") {
        return ["OPEN", "FULL", "IN_PROGRESS", "WAITING_FOR_REPLACEMENT"].includes(g.status);
      }
      if (filter === "PENDING_REQUESTS") {
        return g.pendingRequests.length > 0;
      }
      if (filter === "HISTORY") {
        return ["COMPLETED", "CANCELLED", "INCOMPLETE"].includes(g.status);
      }
      return true;
    });
  }, [games, filter]);

  async function revealPin(gameId: string) {
    setFeedback(null);
    setBusyKey(`pin:${gameId}`);
    try {
      const res = await fetch(`/api/admin/games/${gameId}/pin-audit`, { method: "POST" });
      const data = (await res.json()) as { roomPin?: string | null; error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not reveal Room PIN." });
        return;
      }
      setRevealedPins((prev) => ({ ...prev, [gameId]: data.roomPin ?? "None" }));
      setFeedback({ tone: "success", text: "Room PIN revealed and recorded in Admin Audit Log." });
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusyKey(null);
    }
  }

  async function reviewRequest(gameId: string, participantId: string, decision: "APPROVE" | "DECLINE") {
    setFeedback(null);
    setBusyKey(`req:${participantId}`);
    try {
      const res = await fetch(`/api/games/${gameId}/requests/${participantId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not update request." });
        return;
      }
      setFeedback({
        tone: "success",
        text: `Join request ${decision === "APPROVE" ? "approved" : "declined"}.`,
      });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-white p-4">
        <div className="flex flex-wrap gap-2">
          {[
            ["ALL", `All (${games.length})`],
            ["ACTIVE", "Active & Upcoming"],
            ["PENDING_REQUESTS", "Pending Requests"],
            ["HISTORY", "History"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={`min-h-[36px] rounded-xl px-3.5 text-xs font-semibold ${
                filter === value
                  ? "bg-[var(--navy-900)] text-white"
                  : "border border-[var(--border)] bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/admin/reports/export?dataset=games&format=csv"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-slate-50 px-3 text-xs font-semibold text-[var(--navy-900)]"
          >
            Export CSV
          </a>
          <a
            href="/api/admin/reports/export?dataset=games&format=xlsx"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-slate-50 px-3 text-xs font-semibold text-[var(--navy-900)]"
          >
            Export Excel
          </a>
        </div>
      </div>

      <div className="space-y-3">
        {visible.map((g) => (
          <Card key={g.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="navy">{g.sport.replace("_", " ")}</Badge>
                  <Badge tone="blue">{g.gameType}</Badge>
                  <StatusPill status={g.status} />
                  <span className="text-sm font-bold text-[var(--navy-900)]">
                    {formatDay(g.date)} · {g.period}
                    {g.startTime ? ` (${g.startTime})` : ""}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Organizer: {g.organizerName} · {g.confirmedPlayers.length}/{g.maxPlayers} players ·{" "}
                  {Math.max(0, g.maxPlayers - g.confirmedPlayers.length)} open slot(s) ·{" "}
                  {g.waitlistCount} waiting · Mode: {g.joinMode}
                </p>
                {g.confirmedPlayers.length > 0 ? (
                  <p className="mt-1 text-xs text-slate-600">
                    Roster: {g.confirmedPlayers.map((p) => p.name).join(", ")}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {g.hasRoomPin ? (
                  revealedPins[g.id] ? (
                    <Badge tone="lime">PIN: {revealedPins[g.id]}</Badge>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey === `pin:${g.id}`}
                      onClick={() => revealPin(g.id)}
                      className="min-h-[36px] rounded-lg border border-[var(--border)] bg-slate-50 px-3 text-xs font-semibold text-[var(--navy-900)] hover:bg-slate-100"
                    >
                      Reveal PIN (Audited)
                    </button>
                  )
                ) : null}
                <Link
                  href="/staff/checkins"
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border)] bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Check-In Desk
                </Link>
                <Link
                  href={`/portal/games/${g.id}`}
                  className="inline-flex min-h-[36px] items-center rounded-lg bg-[var(--stadium-blue)] px-3 text-xs font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
                >
                  Manage Room →
                </Link>
              </div>
            </div>

            {g.pendingRequests.length > 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                <p className="text-xs font-bold text-amber-900">
                  Pending Join Requests ({g.pendingRequests.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {g.pendingRequests.map((req) => (
                    <div
                      key={req.id}
                      className="flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-semibold text-[var(--navy-900)]">{req.name}</span>
                      <button
                        type="button"
                        disabled={busyKey === `req:${req.id}`}
                        onClick={() => reviewRequest(g.id, req.id, "APPROVE")}
                        className="rounded bg-emerald-600 px-2 py-0.5 font-semibold text-white hover:bg-emerald-700"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `req:${req.id}`}
                        onClick={() => reviewRequest(g.id, req.id, "DECLINE")}
                        className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 font-semibold text-rose-800 hover:bg-rose-100"
                      >
                        Decline
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>
        ))}
      </div>
    </div>
  );
}
