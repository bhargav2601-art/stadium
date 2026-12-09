import { redirect } from "next/navigation";
import { MembershipsAdminClient } from "@/components/admin/MembershipsAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can, hasPermission } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";
import { getSettings } from "@/server/settings";

export const metadata = { title: "Memberships & Pricing" };

export default async function AdminMembershipsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/memberships");
  if (!can(user.role, "members.manage")) redirect("/portal");

  const [memberships, pendingRequests, renewalHistory, settings] = await Promise.all([
    prisma.membership.findMany({
      include: { user: { select: { id: true, name: true, email: true, role: true, blocked: true } } },
      orderBy: [{ status: "asc" }, { expiresAt: "asc" }],
      take: 150,
    }),
    prisma.payment.findMany({
      where: { status: "PENDING_VERIFICATION" },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
    prisma.payment.findMany({
      where: { status: { in: ["PAID", "REFUNDED"] }, purpose: "RENEWAL" },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    getSettings(),
  ]);

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Membership Lifecycle & Requests"
      subtitle="Review pending membership activations, monitor expiring/expired accounts, dispatch expiry reminders, inspect renewals, and manage Owner pricing."
    >
      <MembershipsAdminClient
        canEditPricing={can(user.role, "pricing.update")}
        canVerifyPayments={hasPermission(user, "payments.verify")}
        pricing={{
          initialPaise: settings["membership.initial_paise"],
          monthlyPaise: settings["membership.monthly_paise"],
          periodDays: settings["membership.period_days"],
        }}
        pendingRequests={pendingRequests.map((p) => ({
          paymentId: p.id,
          userId: p.user.id,
          userName: p.user.name,
          userEmail: p.user.email,
          purpose: p.purpose,
          amountPaise: p.amountPaise,
          offlineReference: p.offlineReference,
          createdAt: p.createdAt.toISOString(),
        }))}
        memberships={memberships.map((m) => ({
          id: m.id,
          userId: m.userId,
          userName: m.user.name,
          userEmail: m.user.email,
          role: m.user.role,
          blocked: m.user.blocked,
          status: m.status,
          startedAt: m.startedAt ? m.startedAt.toISOString() : null,
          expiresAt: m.expiresAt ? m.expiresAt.toISOString() : null,
        }))}
        renewalHistory={renewalHistory.map((r) => ({
          id: r.id,
          userName: r.user.name,
          amountPaise: r.amountPaise,
          status: r.status,
          receiptNumber: r.receiptNumber,
          createdAt: r.createdAt.toISOString(),
        }))}
      />
    </PortalShell>
  );
}
