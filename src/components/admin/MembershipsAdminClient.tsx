"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { AlertBanner, Badge, Card, StatCard, StatusPill } from "@/components/ui/primitives";
import { formatInr, formatWhen } from "@/lib/format";

type MembershipRow = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  role: string;
  blocked: boolean;
  status: string;
  startedAt: string | null;
  expiresAt: string | null;
};

type PendingRequestRow = {
  paymentId: string;
  userId: string;
  userName: string;
  userEmail: string;
  purpose: string;
  amountPaise: number;
  offlineReference: string | null;
  createdAt: string;
};

type RenewalRow = {
  id: string;
  userName: string;
  amountPaise: number;
  status: string;
  receiptNumber: string | null;
  createdAt: string;
};

export function MembershipsAdminClient({
  canEditPricing,
  canVerifyPayments,
  pricing,
  pendingRequests,
  memberships,
  renewalHistory,
}: {
  canEditPricing: boolean;
  canVerifyPayments: boolean;
  pricing: { initialPaise: string; monthlyPaise: string; periodDays: string };
  pendingRequests: PendingRequestRow[];
  memberships: MembershipRow[];
  renewalHistory: RenewalRow[];
}) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [initialPaise, setInitialPaise] = useState(pricing.initialPaise);
  const [monthlyPaise, setMonthlyPaise] = useState(pricing.monthlyPaise);
  const [periodDays, setPeriodDays] = useState(pricing.periodDays);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const visible = useMemo(() => {
    if (statusFilter === "ALL") return memberships;
    return memberships.filter((m) => m.status === statusFilter);
  }, [memberships, statusFilter]);

  const counts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const m of memberships) map[m.status] = (map[m.status] ?? 0) + 1;
    return map;
  }, [memberships]);

  async function decidePending(paymentId: string, decision: "APPROVE" | "REJECT") {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/payments/${paymentId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not process request." });
        return;
      }
      setFeedback({
        tone: "success",
        text: decision === "APPROVE" ? "Membership request approved & activated." : "Request rejected.",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function patchMembership(userId: string, body: Record<string, unknown>, okText: string) {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/members/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Membership update failed." });
        return;
      }
      setFeedback({ tone: "success", text: okText });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function triggerExpiryReminders() {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/memberships/notify-expiry", { method: "POST" });
      const data = (await res.json()) as { checked?: number; notified?: number; error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not send reminders." });
        return;
      }
      setFeedback({
        tone: "success",
        text: `Checked ${data.checked ?? 0} memberships and sent ${data.notified ?? 0} expiry reminder(s).`,
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function savePricing(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entries: {
            "membership.initial_paise": initialPaise,
            "membership.monthly_paise": monthlyPaise,
            "membership.period_days": periodDays,
          },
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Failed to update pricing." });
        return;
      }
      setFeedback({ tone: "success", text: "Membership plan pricing synced across all endpoints." });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active" value={counts.ACTIVE ?? 0} accent />
        <StatCard label="Expiring Soon" value={counts.EXPIRING_SOON ?? 0} hint="Ready for renewal reminders" />
        <StatCard label="Expired / Suspended" value={(counts.EXPIRED ?? 0) + (counts.SUSPENDED ?? 0)} />
        <StatCard label="Pending Requests" value={pendingRequests.length} hint="Awaiting verification" />
      </div>

      {canEditPricing ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-[var(--navy-900)]">Owner Membership Pricing</h2>
              <p className="text-xs text-[var(--muted)]">
                Single source of truth for Razorpay/Sandbox orders and counter receipts (default ₹5,000 initial / ₹1,000 monthly).
              </p>
            </div>
            <Badge tone="navy">Owner Only</Badge>
          </div>
          <form onSubmit={savePricing} className="grid gap-3 sm:grid-cols-4">
            <label className="text-xs font-semibold text-slate-700">
              Initial Fee (paise)
              <input
                type="number"
                min={100}
                value={initialPaise}
                onChange={(e) => setInitialPaise(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Monthly Renewal (paise)
              <input
                type="number"
                min={100}
                value={monthlyPaise}
                onChange={(e) => setMonthlyPaise(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Period (days)
              <input
                type="number"
                min={1}
                max={365}
                value={periodDays}
                onChange={(e) => setPeriodDays(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={busy}
                className="min-h-[42px] w-full rounded-xl bg-[var(--stadium-blue)] px-4 text-xs font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
              >
                Update Pricing Plans
              </button>
            </div>
          </form>
        </Card>
      ) : null}

      {pendingRequests.length > 0 ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-bold text-[var(--navy-900)]">Pending Membership Requests</h2>
          <div className="space-y-2.5">
            {pendingRequests.map((req) => (
              <div
                key={req.paymentId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"
              >
                <div>
                  <p className="font-bold text-[var(--navy-900)]">
                    {req.userName} ({req.userEmail})
                  </p>
                  <p className="text-xs text-slate-700">
                    {req.purpose} · {formatInr(req.amountPaise)} · Ref: {req.offlineReference ?? "N/A"} ·{" "}
                    {formatWhen(req.createdAt)}
                  </p>
                </div>
                {canVerifyPayments ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => decidePending(req.paymentId, "APPROVE")}
                      className="min-h-[34px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve & Activate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => decidePending(req.paymentId, "REJECT")}
                      className="min-h-[34px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-800"
                    >
                      Reject
                    </button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-white p-4">
        <div className="flex flex-wrap gap-2">
          {["ALL", "ACTIVE", "EXPIRING_SOON", "EXPIRED", "PENDING", "SUSPENDED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`min-h-[34px] rounded-xl px-3 text-xs font-semibold ${
                statusFilter === st
                  ? "bg-[var(--navy-900)] text-white"
                  : "border border-[var(--border)] bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {st.replace("_", " ")}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={triggerExpiryReminders}
          className="min-h-[38px] rounded-xl bg-[var(--stadium-blue)] px-4 text-xs font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
        >
          Send Expiry Reminders Now
        </button>
      </div>

      <div className="space-y-3">
        {visible.map((m) => (
          <Card key={m.id} className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href={`/admin/members/${m.userId}`}
                  className="text-base font-bold text-[var(--navy-900)] hover:underline"
                >
                  {m.userName}
                </Link>
                <StatusPill status={m.status} />
                {m.blocked ? <Badge tone="red">BLOCKED</Badge> : null}
              </div>
              <p className="mt-1 text-xs text-[var(--muted)]">
                {m.userEmail}
                {m.startedAt ? ` · Started ${formatWhen(m.startedAt)}` : ""}
                {m.expiresAt ? ` · Expires ${formatWhen(m.expiresAt)}` : ""}
              </p>
            </div>
            {m.role === "MEMBER" || m.role === "STAFF" ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    patchMembership(
                      m.userId,
                      { extendDays: 30, membershipStatus: "ACTIVE" },
                      `Extended ${m.userName} by 30 days.`,
                    )
                  }
                  className="min-h-[34px] rounded-lg bg-[var(--stadium-blue)] px-3 text-xs font-semibold text-white"
                >
                  +30d Renew
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    patchMembership(
                      m.userId,
                      { membershipStatus: m.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED" },
                      `Updated suspension state for ${m.userName}.`,
                    )
                  }
                  className="min-h-[34px] rounded-lg border border-[var(--border)] bg-white px-3 text-xs font-semibold text-slate-700"
                >
                  {m.status === "SUSPENDED" ? "Unsuspend" : "Suspend"}
                </button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>

      <Card>
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Recent Renewal History</h2>
        <div className="mt-3 space-y-2">
          {renewalHistory.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">No completed renewals yet.</p>
          ) : (
            renewalHistory.map((r) => (
              <div
                key={r.id}
                className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2 text-sm"
              >
                <span>
                  <span className="font-semibold text-[var(--navy-900)]">{r.userName}</span> ·{" "}
                  {formatInr(r.amountPaise)} · {formatWhen(r.createdAt)}
                  {r.receiptNumber ? ` · ${r.receiptNumber}` : ""}
                </span>
                <StatusPill status={r.status} />
              </div>
            ))
          )}
        </div>
      </Card>
    </div>
  );
}
