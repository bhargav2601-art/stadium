import { prisma } from "@/lib/db";
import { kolkataParts } from "@/domain/time";

export type DashboardAnalytics = Awaited<ReturnType<typeof getDashboardAnalytics>>;

function monthKey(date: Date) {
  return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
}

function monthLabel(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, 15)).toLocaleDateString("en-IN", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

export async function getDashboardAnalytics() {
  const now = new Date();
  const todayIso = kolkataParts(now).date;
  const todayDate = new Date(`${todayIso}T00:00:00.000Z`);
  const monthStart = new Date(`${todayIso.slice(0, 7)}-01T00:00:00+05:30`);
  const yearStart = new Date(`${todayIso.slice(0, 4)}-01-01T00:00:00+05:30`);
  const dayStart = new Date(`${todayIso}T00:00:00+05:30`);

  const sixMonthsAgo = new Date(monthStart);
  sixMonthsAgo.setUTCMonth(sixMonthsAgo.getUTCMonth() - 5);

  const [
    totalMembers,
    activeMemberships,
    expiredMemberships,
    expiringSoonMemberships,
    pendingMemberships,
    suspendedMemberships,
    pendingPayments,
    todaysGames,
    courts,
    paidMonthlyAgg,
    paidAnnualAgg,
    paidTodayAgg,
    refundedAgg,
    recentRegistrations,
    recentActivity,
    paidSixMonths,
    usersSixMonths,
    gamesBySport,
    checkInsThirtyDays,
    recentPaidPayments,
    publishedEventsCount,
  ] = await Promise.all([
    prisma.user.count({ where: { role: "MEMBER" } }),
    prisma.membership.count({ where: { status: "ACTIVE" } }),
    prisma.membership.count({ where: { status: "EXPIRED" } }),
    prisma.membership.count({ where: { status: "EXPIRING_SOON" } }),
    prisma.membership.count({ where: { status: "PENDING" } }),
    prisma.membership.count({ where: { status: "SUSPENDED" } }),
    prisma.payment.count({ where: { status: "PENDING_VERIFICATION" } }),
    prisma.game.count({
      where: {
        date: todayDate,
        status: { in: ["OPEN", "FULL", "IN_PROGRESS", "WAITING_FOR_REPLACEMENT", "COMPLETED"] },
      },
    }),
    prisma.court.findMany({ include: { facility: { select: { name: true, kind: true } } } }),
    prisma.payment.aggregate({
      where: { status: "PAID", createdAt: { gte: monthStart } },
      _sum: { amountPaise: true },
      _count: true,
    }),
    prisma.payment.aggregate({
      where: { status: "PAID", createdAt: { gte: yearStart } },
      _sum: { amountPaise: true },
      _count: true,
    }),
    prisma.payment.aggregate({
      where: { status: "PAID", createdAt: { gte: dayStart } },
      _sum: { amountPaise: true },
      _count: true,
    }),
    prisma.payment.aggregate({
      where: { status: "REFUNDED" },
      _sum: { amountPaise: true },
      _count: true,
    }),
    prisma.user.findMany({
      include: { membership: { select: { status: true, expiresAt: true } } },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.adminAuditLog.findMany({
      include: { actor: { select: { name: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    prisma.payment.findMany({
      where: { status: "PAID", createdAt: { gte: sixMonthsAgo } },
      select: { amountPaise: true, createdAt: true, purpose: true },
    }),
    prisma.user.findMany({
      where: { role: "MEMBER", createdAt: { gte: sixMonthsAgo } },
      select: { createdAt: true },
    }),
    prisma.game.groupBy({
      by: ["status"],
      _count: true,
    }),
    prisma.facilityCheckIn.findMany({
      where: { checkedInAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      include: { facility: { select: { name: true, kind: true } } },
    }),
    prisma.payment.findMany({
      include: { user: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.stadiumEvent.count({ where: { status: "PUBLISHED" } }),
  ]);

  const months: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 15));
    months.push(monthKey(d));
  }

  const revenueSeries = months.map((ym) => {
    const matching = paidSixMonths.filter((p) => monthKey(p.createdAt) === ym);
    return {
      month: monthLabel(ym),
      revenuePaise: matching.reduce((acc, p) => acc + p.amountPaise, 0),
      paymentsCount: matching.length,
      renewalsCount: matching.filter((p) => p.purpose === "RENEWAL").length,
      registrationsCount: usersSixMonths.filter((u) => monthKey(u.createdAt) === ym).length,
    };
  });

  const usageMap = new Map<string, number>();
  for (const c of checkInsThirtyDays) {
    usageMap.set(c.facility.name, (usageMap.get(c.facility.name) ?? 0) + 1);
  }
  const facilityUsage = Array.from(usageMap.entries())
    .map(([facilityName, checkIns]) => ({ facilityName, checkIns }))
    .sort((a, b) => b.checkIns - a.checkIns);

  return {
    counts: {
      totalMembers,
      activeMemberships,
      expiredMemberships,
      expiringSoonMemberships,
      pendingMemberships,
      suspendedMemberships,
      pendingPayments,
      todaysGames,
      availableCourts: courts.filter((c) => c.status === "AVAILABLE").length,
      totalCourts: courts.length,
      publishedEventsCount,
    },
    revenue: {
      todayPaise: paidTodayAgg._sum.amountPaise ?? 0,
      todayCount: paidTodayAgg._count,
      monthlyPaise: paidMonthlyAgg._sum.amountPaise ?? 0,
      monthlyCount: paidMonthlyAgg._count,
      annualPaise: paidAnnualAgg._sum.amountPaise ?? 0,
      annualCount: paidAnnualAgg._count,
      refundedPaise: refundedAgg._sum.amountPaise ?? 0,
      refundedCount: refundedAgg._count,
    },
    revenueSeries,
    facilityUsage,
    gamesByStatus: gamesBySport.map((g) => ({ status: g.status, count: g._count })),
    recentRegistrations,
    recentActivity,
    recentPayments: recentPaidPayments,
    courts,
  };
}
