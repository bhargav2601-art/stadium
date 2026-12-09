import { Card } from "@/components/ui/primitives";
import { formatInr } from "@/lib/format";

export function AnalyticsCharts({
  revenueSeries,
  facilityUsage,
  membershipBreakdown,
}: {
  revenueSeries: Array<{
    month: string;
    revenuePaise: number;
    paymentsCount: number;
    renewalsCount: number;
    registrationsCount: number;
  }>;
  facilityUsage: Array<{ facilityName: string; checkIns: number }>;
  membershipBreakdown: Array<{ label: string; count: number; color: string }>;
}) {
  const maxRevenue = Math.max(1, ...revenueSeries.map((r) => r.revenuePaise));
  const maxUsage = Math.max(1, ...facilityUsage.map((f) => f.checkIns));
  const totalMemberships = Math.max(
    1,
    membershipBreakdown.reduce((acc, item) => acc + item.count, 0),
  );

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="space-y-4 lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-[var(--navy-900)]">6-Month Revenue & Registrations</h2>
            <p className="text-xs text-[var(--muted)]">Verified PAID revenue alongside new member signups.</p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
            Last 6 Months
          </span>
        </div>

        <div className="grid grid-cols-6 items-end gap-3 pt-2">
          {revenueSeries.map((item) => {
            const pct = Math.max(8, Math.round((item.revenuePaise / maxRevenue) * 100));
            return (
              <div key={item.month} className="flex flex-col items-center gap-2">
                <span className="text-[11px] font-semibold text-[var(--navy-900)]">
                  {formatInr(item.revenuePaise)}
                </span>
                <div className="flex h-36 w-full max-w-[44px] items-end rounded-xl bg-slate-100 p-1">
                  <div
                    className="w-full rounded-lg bg-[var(--stadium-blue)] transition-all"
                    style={{ height: `${pct}%` }}
                    title={`${item.month}: ${formatInr(item.revenuePaise)} (${item.paymentsCount} payments)`}
                  />
                </div>
                <div className="text-center">
                  <p className="text-xs font-bold text-[var(--navy-900)]">{item.month}</p>
                  <p className="text-[11px] text-[var(--muted)]">+{item.registrationsCount} users</p>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card className="space-y-5">
        <div>
          <h2 className="text-lg font-bold text-[var(--navy-900)]">Memberships & Usage</h2>
          <p className="text-xs text-[var(--muted)]">Current status distribution & 30-day check-ins.</p>
        </div>

        <div className="space-y-2.5">
          {membershipBreakdown.map((row) => {
            const width = Math.round((row.count / totalMemberships) * 100);
            return (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--navy-900)]">
                  <span>{row.label}</span>
                  <span>
                    {row.count} ({width}%)
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div className={`h-full rounded-full ${row.color}`} style={{ width: `${width}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        <div className="border-t border-[var(--border)] pt-4">
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            30-Day Facility Check-Ins
          </p>
          {facilityUsage.length === 0 ? (
            <p className="text-xs text-[var(--muted)]">No check-ins recorded in the last 30 days.</p>
          ) : (
            <div className="space-y-2">
              {facilityUsage.map((f) => {
                const width = Math.max(6, Math.round((f.checkIns / maxUsage) * 100));
                return (
                  <div key={f.facilityName} className="space-y-1">
                    <div className="flex items-center justify-between text-xs text-slate-700">
                      <span className="font-medium">{f.facilityName}</span>
                      <span className="font-bold text-[var(--navy-900)]">{f.checkIns}</span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full bg-[var(--lime)]" style={{ width: `${width}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
