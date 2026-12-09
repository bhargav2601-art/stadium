import Link from "next/link";
import { redirect } from "next/navigation";
import { AnalyticsCharts } from "@/components/admin/AnalyticsCharts";
import { PortalShell } from "@/components/layout/PortalShell";
import { Badge, Card, StatCard, StatusPill } from "@/components/ui/primitives";
import { can, roleLabel } from "@/domain/permissions";
import { formatInr, formatWhen } from "@/lib/format";
import { getDashboardAnalytics } from "@/server/admin-analytics";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Admin Overview" };

export default async function AdminOverviewPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin");
  if (!can(user.role, "members.manage")) redirect("/portal");

  const analytics = await getDashboardAnalytics();
  const isOwner = user.role === "SUPER_ADMINISTRATOR";

  const shortcuts: Array<[string, string, boolean]> = [
    ["/admin/members", "Members & Profiles", true],
    ["/admin/staff", "Staff & Role Management", can(user.role, "staff.create")],
    ["/admin/memberships", "Memberships & Renewals", true],
    ["/admin/payments", "Payments & Verification", can(user.role, "payments.verify")],
    ["/admin/games", "Games & Room Operations", can(user.role, "games.moderate")],
    ["/admin/facilities", "Facilities & Schedules", can(user.role, "facilities.manage")],
    ["/admin/events", "Events & Tournaments", can(user.role, "events.manage")],
    ["/admin/reports", "Reports & Moderation", can(user.role, "reports.view")],
    ["/admin/content", "Website Content", can(user.role, "content.manage")],
    ["/admin/audit", "Activity Audit Logs", can(user.role, "audit.read")],
    ["/admin/settings", "System Settings", can(user.role, "settings.critical")],
  ];

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title={isOwner ? "Owner Administration" : "Manager Administration"}
      subtitle="Live stadium metrics, membership health, collected revenue, facility availability, and operational shortcuts."
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Memberships"
          value={analytics.counts.activeMemberships}
          hint={`${analytics.counts.totalMembers} total member accounts`}
          accent
        />
        <StatCard
          label="Expiring Soon / Expired"
          value={`${analytics.counts.expiringSoonMemberships} / ${analytics.counts.expiredMemberships}`}
          hint={`${analytics.counts.pendingMemberships} pending activation`}
        />
        <StatCard
          label="Monthly Collected Revenue"
          value={isOwner ? formatInr(analytics.revenue.monthlyPaise) : `${analytics.revenue.monthlyCount} paid`}
          hint={
            isOwner
              ? `${analytics.revenue.monthlyCount} verified payments · ${analytics.counts.pendingPayments} pending`
              : `${analytics.counts.pendingPayments} offline verification(s) queued`
          }
        />
        <StatCard
          label="Today's Games & Courts"
          value={`${analytics.counts.todaysGames} games`}
          hint={`${analytics.counts.availableCourts}/${analytics.counts.totalCourts} courts open · ${analytics.counts.publishedEventsCount} event(s)`}
        />
      </div>

      <AnalyticsCharts
        revenueSeries={
          isOwner
            ? analytics.revenueSeries
            : analytics.revenueSeries.map((r) => ({ ...r, revenuePaise: 0 }))
        }
        facilityUsage={analytics.facilityUsage}
        membershipBreakdown={[
          { label: "Active", count: analytics.counts.activeMemberships, color: "bg-emerald-500" },
          { label: "Expiring Soon", count: analytics.counts.expiringSoonMemberships, color: "bg-amber-400" },
          { label: "Pending", count: analytics.counts.pendingMemberships, color: "bg-[var(--stadium-blue)]" },
          { label: "Expired / Suspended", count: analytics.counts.expiredMemberships + analytics.counts.suspendedMemberships, color: "bg-rose-500" },
        ]}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--navy-900)]">Recent Registrations</h2>
            <Link href="/admin/members" className="text-xs font-semibold text-[var(--stadium-blue)] hover:underline">
              View All Members →
            </Link>
          </div>
          <div className="mt-4 space-y-2.5">
            {analytics.recentRegistrations.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
              >
                <div>
                  <Link href={`/admin/members/${m.id}`} className="font-semibold text-[var(--navy-900)] hover:underline">
                    {m.name}
                  </Link>
                  <p className="text-xs text-[var(--muted)]">
                    {roleLabel(m.role)} · Joined {formatWhen(m.createdAt)}
                  </p>
                </div>
                <StatusPill status={m.membership?.status ?? "PENDING"} />
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-[var(--navy-900)]">
              {isOwner ? "Recent Admin Activity" : "Recent Payment Activity"}
            </h2>
            <Link
              href={isOwner ? "/admin/audit" : "/admin/payments"}
              className="text-xs font-semibold text-[var(--stadium-blue)] hover:underline"
            >
              {isOwner ? "Full Audit Log →" : "Verify Payments →"}
            </Link>
          </div>
          <div className="mt-4 space-y-2.5">
            {isOwner
              ? analytics.recentActivity.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-[var(--navy-900)]">
                        {log.action} · <span className="font-normal text-[var(--muted)]">{log.entity}</span>
                      </p>
                      <p className="text-xs text-[var(--muted)]">
                        {log.actor.name} · {formatWhen(log.createdAt)}
                      </p>
                    </div>
                    <Badge tone="navy">{roleLabel(log.actor.role)}</Badge>
                  </div>
                ))
              : analytics.recentPayments.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
                  >
                    <div>
                      <p className="font-semibold text-[var(--navy-900)]">{p.user.name}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {p.purpose} · {formatInr(p.amountPaise)} · {formatWhen(p.createdAt)}
                      </p>
                    </div>
                    <StatusPill status={p.status} />
                  </div>
                ))}
          </div>
        </Card>
      </div>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Management Console Shortcuts</h2>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {shortcuts
            .filter(([, , allowed]) => allowed)
            .map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className="flex min-h-[44px] items-center justify-between rounded-xl border border-[var(--border)] px-4 text-sm font-semibold text-[var(--navy-900)] hover:border-[var(--stadium-blue)] hover:text-[var(--stadium-blue)]"
              >
                <span>{label}</span>
                <span>→</span>
              </Link>
            ))}
        </div>
      </Card>
    </PortalShell>
  );
}
