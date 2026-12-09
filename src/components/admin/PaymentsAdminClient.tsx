"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertBanner, Badge, Card, StatusPill } from "@/components/ui/primitives";
import { formatInr, formatWhen } from "@/lib/format";

type PaymentRow = {
  id: string;
  receiptNumber: string | null;
  purpose: string;
  method: string;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  status: string;
  offlineReference: string | null;
  refundMethod: string | null;
  refundReference: string | null;
  refundReason: string | null;
  createdAt: string;
  verifiedAt: string | null;
  user: { name: string; email: string };
};

export function PaymentsAdminClient({
  canRefund,
  canExport,
  payments,
}: {
  canRefund: boolean;
  canExport: boolean;
  payments: PaymentRow[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [refundRefs, setRefundRefs] = useState<Record<string, string>>({});
  const [refundReasons, setRefundReasons] = useState<Record<string, string>>({});
  const [revokeMap, setRevokeMap] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.user.name.toLowerCase().includes(q) ||
        p.user.email.toLowerCase().includes(q) ||
        (p.receiptNumber?.toLowerCase().includes(q) ?? false) ||
        (p.offlineReference?.toLowerCase().includes(q) ?? false) ||
        (p.providerPaymentId?.toLowerCase().includes(q) ?? false) ||
        (p.providerOrderId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [payments, search, statusFilter]);

  async function decide(paymentId: string, decision: "APPROVE" | "REJECT") {
    setFeedback(null);
    setBusyId(paymentId);
    try {
      const res = await fetch(`/api/admin/payments/${paymentId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          reason: reasons[paymentId]?.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not process verification." });
        return;
      }
      setFeedback({
        tone: "success",
        text:
          decision === "APPROVE"
            ? "Offline payment approved and membership updated."
            : "Offline payment rejected.",
      });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusyId(null);
    }
  }

  async function submitRefund(payment: PaymentRow) {
    setFeedback(null);
    setBusyId(payment.id);
    try {
      const res = await fetch(`/api/admin/payments/${payment.id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: refundReasons[payment.id]?.trim() || "",
          refundReference: refundRefs[payment.id]?.trim() || undefined,
          revokeMembership: Boolean(revokeMap[payment.id]),
          useProviderApi:
            payment.method === "ONLINE" &&
            payment.provider === "razorpay" &&
            Boolean(payment.providerPaymentId && !payment.providerPaymentId.startsWith("pay_sandbox_")),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Refund failed." });
        return;
      }
      setFeedback({ tone: "success", text: `Refund recorded & audited for ${payment.user.name}.` });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-white p-4">
        <input
          type="search"
          aria-label="Search payments"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search member, receipt, UTR, or Razorpay ID..."
          className="min-w-[220px] flex-1 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
        />
        <select
          aria-label="Filter payment status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-medium text-slate-700"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING_VERIFICATION">Pending Verification</option>
          <option value="PAID">Paid</option>
          <option value="REFUNDED">Refunded</option>
          <option value="FAILED">Failed</option>
          <option value="REJECTED">Rejected</option>
          <option value="CREATED">Created / Incomplete</option>
        </select>

        {canExport ? (
          <div className="flex items-center gap-2">
            <a
              href="/api/admin/reports/export?dataset=payments&format=csv"
              className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-slate-50 px-3 text-xs font-semibold text-[var(--navy-900)]"
            >
              Export CSV
            </a>
            <a
              href="/api/admin/reports/export?dataset=payments&format=xlsx"
              className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-slate-50 px-3 text-xs font-semibold text-[var(--navy-900)]"
            >
              Export Excel
            </a>
          </div>
        ) : null}
      </div>

      <div className="space-y-3">
        {visible.map((p) => (
          <Card key={p.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-[var(--navy-900)]">{p.user.name}</span>
                  <Badge tone="navy">{p.purpose.replace("_", " ")}</Badge>
                  <Badge tone="slate">
                    {p.method} · {p.provider}
                  </Badge>
                  <StatusPill status={p.status} />
                </div>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {p.user.email ? `${p.user.email} · ` : ""}
                  {formatInr(p.amountPaise)} · Created {formatWhen(p.createdAt)}
                  {p.receiptNumber ? ` · Receipt: ${p.receiptNumber}` : ""}
                </p>
                {p.offlineReference ? (
                  <p className="mt-1 text-xs font-semibold text-[var(--navy-900)]">
                    Desk Reference: {p.offlineReference}
                  </p>
                ) : null}
                {p.providerOrderId || p.providerPaymentId ? (
                  <p className="mt-1 text-xs text-slate-600">
                    Gateway Refs: {p.providerOrderId ?? "—"} / {p.providerPaymentId ?? "—"}
                  </p>
                ) : null}
                {p.status === "REFUNDED" ? (
                  <p className="mt-1 text-xs font-semibold text-amber-900">
                    Refunded ({p.refundMethod ?? "MANUAL"}): {p.refundReference ?? "—"} · {p.refundReason}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {p.receiptNumber ? (
                  <Link
                    href={`/portal/receipts/${p.id}`}
                    className="inline-flex min-h-[36px] items-center rounded-lg border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--navy-900)] hover:border-[var(--stadium-blue)]"
                  >
                    View Receipt
                  </Link>
                ) : null}

                {p.status === "PENDING_VERIFICATION" ? (
                  <>
                    <input
                      type="text"
                      placeholder="Rejection note (optional)"
                      value={reasons[p.id] ?? ""}
                      onChange={(e) => setReasons((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      className="rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => decide(p.id, "APPROVE")}
                      className="min-h-[36px] rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Approve & Activate
                    </button>
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => decide(p.id, "REJECT")}
                      className="min-h-[36px] rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                    >
                      Reject
                    </button>
                  </>
                ) : null}
              </div>
            </div>

            {canRefund && p.status === "PAID" ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3 text-xs">
                <input
                  type="text"
                  placeholder="Refund reason (required)"
                  value={refundReasons[p.id] ?? ""}
                  onChange={(e) => setRefundReasons((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  className="min-w-[180px] flex-1 rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  placeholder="Bank / UPI / Desk reversal ref"
                  value={refundRefs[p.id] ?? ""}
                  onChange={(e) => setRefundRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                  className="min-w-[180px] rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5"
                />
                <label className="inline-flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(revokeMap[p.id])}
                    onChange={(e) => setRevokeMap((prev) => ({ ...prev, [p.id]: e.target.checked }))}
                  />
                  Cancel membership
                </label>
                <button
                  type="button"
                  disabled={busyId === p.id}
                  onClick={() => submitRefund(p)}
                  className="min-h-[34px] rounded-lg border border-amber-300 bg-amber-50 px-3 font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Process Audited Refund
                </button>
              </div>
            ) : null}
          </Card>
        ))}
      </div>
    </div>
  );
}
