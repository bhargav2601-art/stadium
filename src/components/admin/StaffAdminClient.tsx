"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertBanner, Badge, Card } from "@/components/ui/primitives";
import { roleLabel, type Role } from "@/domain/permissions";
import { formatWhen } from "@/lib/format";

type StaffRow = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  blocked: boolean;
  deactivatedReason: string | null;
  deskPaymentAuthorized: boolean;
  assignments: Array<{ facilityId: string; facilityName: string }>;
};

type FacilityOption = { id: string; name: string; kind: string };

type StaffLogRow = {
  id: string;
  actorName: string;
  actorRole: Role;
  action: string;
  entity: string;
  entityId: string;
  ipAddress: string | null;
  createdAt: string;
};

export function StaffAdminClient({
  currentUserId,
  facilities,
  staffUsers,
  staffLogs,
}: {
  currentUserId: string;
  facilities: FacilityOption[];
  staffUsers: StaffRow[];
  staffLogs: StaffLogRow[];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"STAFF" | "ADMINISTRATOR">("STAFF");
  const [deskPaymentAuthorized, setDeskPaymentAuthorized] = useState(false);
  const [selectedFacilities, setSelectedFacilities] = useState<string[]>([]);
  const [resetPasswords, setResetPasswords] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  function toggleFacility(facilityId: string) {
    setSelectedFacilities((prev) =>
      prev.includes(facilityId) ? prev.filter((id) => id !== facilityId) : [...prev, facilityId],
    );
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          phone: phone || null,
          password,
          role,
          deskPaymentAuthorized,
          facilityIds: selectedFacilities,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not create account." });
        return;
      }
      setName("");
      setEmail("");
      setPhone("");
      setPassword("");
      setDeskPaymentAuthorized(false);
      setSelectedFacilities([]);
      setFeedback({ tone: "success", text: `${roleLabel(role)} account created cleanly.` });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  async function patchStaff(id: string, payload: Record<string, unknown>, successText: string) {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/staff/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Update failed." });
        return;
      }
      setFeedback({ tone: "success", text: successText });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(id: string, targetName: string) {
    const nextPassword = resetPasswords[id] ?? "";
    if (nextPassword.length < 10) {
      setFeedback({ tone: "error", text: "Enter a temporary password of at least 10 characters." });
      return;
    }
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/staff/${id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: nextPassword }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Password reset failed." });
        return;
      }
      setResetPasswords((prev) => ({ ...prev, [id]: "" }));
      setFeedback({
        tone: "success",
        text: `Password reset for ${targetName}; existing sessions invalidated.`,
      });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Create Staff or Manager Account</h2>
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Staff email address"
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
            <input
              type="password"
              required
              minLength={10}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Initial password (min 10 chars)"
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <label className="text-xs font-semibold text-slate-700">
              Role{" "}
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as "STAFF" | "ADMINISTRATOR")}
                className="ml-1 rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 text-sm"
              >
                <option value="STAFF">Staff</option>
                <option value="ADMINISTRATOR">Manager</option>
              </select>
            </label>

            {role === "STAFF" ? (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={deskPaymentAuthorized}
                  onChange={(e) => setDeskPaymentAuthorized(e.target.checked)}
                />
                Authorize Desk Payment Verification
              </label>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700">Facility Scope:</span>
              {facilities.map((f) => (
                <label
                  key={f.id}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-slate-50 px-2.5 py-1 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selectedFacilities.includes(f.id)}
                    onChange={() => toggleFacility(f.id)}
                  />
                  {f.name}
                </label>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] rounded-xl bg-[var(--stadium-blue)] px-5 text-sm font-semibold text-white hover:bg-[var(--stadium-blue-hover)] disabled:opacity-50"
          >
            Create {roleLabel(role)} Account
          </button>
        </form>
      </Card>

      <div className="space-y-3">
        {staffUsers.map((s) => {
          const isSelf = s.id === currentUserId;
          return (
            <Card key={s.id} className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-[var(--navy-900)]">{s.name}</h3>
                    <Badge tone="navy">{roleLabel(s.role)}</Badge>
                    {s.role === "STAFF" && s.deskPaymentAuthorized ? (
                      <Badge tone="green">Desk Pay Authorized</Badge>
                    ) : null}
                    {s.blocked ? <Badge tone="red">DEACTIVATED</Badge> : <Badge tone="green">ACTIVE</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">
                    {s.email}
                    {s.phone ? ` · ${s.phone}` : ""}
                    {s.assignments.length > 0
                      ? ` · Assigned: ${s.assignments.map((a) => a.facilityName).join(", ")}`
                      : " · All Facilities"}
                  </p>
                </div>

                {!isSelf && s.role !== "SUPER_ADMINISTRATOR" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Role for ${s.name}`}
                      disabled={busy}
                      value={s.role}
                      onChange={(e) => patchStaff(s.id, { role: e.target.value }, `Updated role for ${s.name}.`)}
                      className="rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 text-xs font-semibold"
                    >
                      <option value="MEMBER">Member</option>
                      <option value="STAFF">Staff</option>
                      <option value="ADMINISTRATOR">Manager</option>
                    </select>

                    {s.role === "STAFF" ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          patchStaff(
                            s.id,
                            { deskPaymentAuthorized: !s.deskPaymentAuthorized },
                            `Updated desk payment authorization for ${s.name}.`,
                          )
                        }
                        className="min-h-[34px] rounded-lg border border-[var(--border)] bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {s.deskPaymentAuthorized ? "Revoke Desk Pay" : "Grant Desk Pay"}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        patchStaff(
                          s.id,
                          {
                            blocked: !s.blocked,
                            deactivatedReason: s.blocked ? null : "Deactivated by Owner",
                          },
                          `${s.blocked ? "Reactivated" : "Deactivated"} ${s.name}.`,
                        )
                      }
                      className="min-h-[34px] rounded-lg border border-rose-300 bg-rose-50 px-3 text-xs font-semibold text-rose-800"
                    >
                      {s.blocked ? "Reactivate" : "Deactivate"}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <input
                        type="password"
                        value={resetPasswords[s.id] ?? ""}
                        onChange={(e) =>
                          setResetPasswords((prev) => ({ ...prev, [s.id]: e.target.value }))
                        }
                        placeholder="New password (10+)"
                        className="w-40 rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleResetPassword(s.id, s.name)}
                        className="min-h-[34px] rounded-lg bg-[var(--navy-900)] px-3 text-xs font-semibold text-white hover:opacity-95"
                      >
                        Reset Password
                      </button>
                    </div>
                  </div>
                ) : (
                  <span className="text-xs font-medium text-slate-400">Protected Owner Account</span>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card>
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Staff & Account Audit History</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] uppercase text-slate-500">
                <th className="py-2 pr-3">Actor</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">IP</th>
                <th className="py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {staffLogs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 pr-3 font-semibold text-[var(--navy-900)]">
                    {l.actorName} ({roleLabel(l.actorRole)})
                  </td>
                  <td className="py-2.5 pr-3">{l.action}</td>
                  <td className="py-2.5 pr-3 text-slate-600">
                    {l.entity} · {l.entityId}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-500">{l.ipAddress ?? "—"}</td>
                  <td className="py-2.5 text-slate-500">{formatWhen(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
