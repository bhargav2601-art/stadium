import { redirect } from "next/navigation";
import { AnalyticsCharts } from "@/components/admin/AnalyticsCharts";
import { ReportsAdminClient } from "@/components/admin/ReportsAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { Badge, Card, StatCard } from "@/components/ui/primitives";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { formatInr } from "@/lib/format";
import { getDashboardAnalytics } from "@/server/admin-analytics";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Reports, Analytics & Moderation" };

export default async function AdminReportsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/reports");
  if (!can(user.role, "reports.view")) redirect("/portal");

  const canFinancial = can(user.role, "reports.financial");

  const [analytics, memberReports, facilityIssues] = await Promise.all([
    getDashboardAnalytics(),
    prisma.memberReport.findMany({
      include: {
        reporter: { select: { name: true } },
        reported: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.facilityReport.findMany({
      include: {
        facility: { select: { name: true } },
        reportedBy: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Reports, Analytics & Moderation"
      subtitle="Financial revenue, membership growth, game & facility utilization, CSV/Excel exports, announcements, and moderation."
    >
      {canFinancial ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Daily Revenue"
            value={formatInr(analytics.revenue.todayPaise)}
            hint={`${analytics.revenue.todayCount} verified payment(s) today`}
            accent
          />
          <StatCard
            label="Monthly Revenue"
            value={formatInr(analytics.revenue.monthlyPaise)}
            hint={`${analytics.revenue.monthlyCount} verified this month`}
          />
          <StatCard
            label="Annual Revenue"
            value={formatInr(analytics.revenue.annualPaise)}
            hint={`${analytics.revenue.annualCount} verified YTD`}
          />
          <StatCard
            label="Total Refunded"
            value={formatInr(analytics.revenue.refundedPaise)}
            hint={`${analytics.revenue.refundedCount} audited refund(s)`}
          />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Active Members" value={analytics.counts.activeMemberships} accent />
          <StatCard label="Expiring / Expired" value={`${analytics.counts.expiringSoonMemberships} / ${analytics.counts.expiredMemberships}`} />
          <StatCard label="Today's Games" value={analytics.counts.todaysGames} />
          <StatCard
            label="Courts Available"
            value={`${analytics.counts.availableCourts}/${analytics.counts.totalCourts}`}
          />
        </div>
      )}

      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--navy-900)]">Download CSV & Excel (.xlsx) Reports</h2>
          <p className="text-xs text-[var(--muted)]">
            Every export is role-checked on the server and logged to Admin Audit Logs.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/admin/reports/export?dataset=members&format=csv"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--navy-900)] hover:bg-slate-50"
          >
            Members CSV
          </a>
          <a
            href="/api/admin/reports/export?dataset=members&format=xlsx"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--navy-900)] hover:bg-slate-50"
          >
            Members Excel
          </a>
          <a
            href="/api/admin/reports/export?dataset=games&format=csv"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--navy-900)] hover:bg-slate-50"
          >
            Games CSV
          </a>
          <a
            href="/api/admin/reports/export?dataset=games&format=xlsx"
            className="inline-flex min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-white px-3 text-xs font-semibold text-[var(--navy-900)] hover:bg-slate-50"
          >
            Games Excel
          </a>
          {canFinancial ? (
            <>
              <a
                href="/api/admin/reports/export?dataset=payments&format=csv"
                className="inline-flex min-h-[36px] items-center rounded-xl bg-[var(--stadium-blue)] px-3 text-xs font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
              >
                Financial Payments CSV
              </a>
              <a
                href="/api/admin/reports/export?dataset=payments&format=xlsx"
                className="inline-flex min-h-[36px] items-center rounded-xl bg-[var(--navy-900)] px-3 text-xs font-semibold text-white"
              >
                Financial Payments Excel
              </a>
            </>
          ) : null}
        </div>
      </Card>

      <AnalyticsCharts
        revenueSeries={
          canFinancial
            ? analytics.revenueSeries
            : analytics.revenueSeries.map((r) => ({ ...r, revenuePaise: 0 }))
        }
        facilityUsage={analytics.facilityUsage}
        membershipBreakdown={[
          { label: "Active", count: analytics.counts.activeMemberships, color: "bg-emerald-500" },
          { label: "Expiring Soon", count: analytics.counts.expiringSoonMemberships, color: "bg-amber-400" },
          { label: "Pending", count: analytics.counts.pendingMemberships, color: "bg-[var(--stadium-blue)]" },
          {
            label: "Expired / Suspended",
            count: analytics.counts.expiredMemberships + analytics.counts.suspendedMemberships,
            color: "bg-rose-500",
          },
        ]}
      />

      <Card className="space-y-3">
        <h2 className="text-base font-bold text-[var(--navy-900)]">Matchmaking Games Breakdown</h2>
        <div className="flex flex-wrap gap-2">
          {analytics.gamesByStatus.map((row) => (
            <Badge key={row.status} tone="navy">
              {row.status.replace(/_/g, " ")}: {row.count}
            </Badge>
          ))}
        </div>
      </Card>

      <ReportsAdminClient
        memberReports={memberReports.map((r) => ({
          id: r.id,
          reason: r.reason,
          status: r.status,
          reporterName: r.reporter.name,
          reportedName: r.reported.name,
          createdAt: r.createdAt.toISOString(),
        }))}
        facilityIssues={facilityIssues.map((f) => ({
          id: f.id,
          facilityName: f.facility.name,
          description: f.description,
          status: f.status,
          reportedByName: f.reportedBy.name,
          createdAt: f.createdAt.toISOString(),
        }))}
      />
    </PortalShell>
  );
}
