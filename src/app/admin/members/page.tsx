import { redirect } from "next/navigation";
import { PortalShell } from "@/components/layout/PortalShell";
import { MembersClient } from "@/components/admin/MembersClient";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Members & Roles" };

export default async function AdminMembersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; filter?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/members");
  if (!can(user.role, "members.manage")) redirect("/portal");

  const resolvedParams = await searchParams;
  const q = resolvedParams.q?.trim() ?? "";
  const filter = resolvedParams.filter?.trim() ?? "ALL";

  const where = {
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: "insensitive" as const } },
            { email: { contains: q, mode: "insensitive" as const } },
            { phone: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : {}),
    ...(filter === "ACTIVE"
      ? { blocked: false, membership: { status: { in: ["ACTIVE" as const, "EXPIRING_SOON" as const] } } }
      : filter === "INACTIVE"
        ? {
            OR: [
              { blocked: true },
              { membership: { status: { in: ["EXPIRED" as const, "PENDING" as const, "SUSPENDED" as const, "CANCELLED" as const] } } },
            ],
          }
        : {}),
  };

  const members = await prisma.user.findMany({
    where,
    include: {
      membership: { select: { status: true, expiresAt: true } },
      playerProfile: { select: { noShowCount: true, flaggedForReview: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Members, Profiles & Account Status"
      subtitle="Search by name, email, or phone; inspect profiles, membership/payment/game histories, activate/deactivate accounts, and export permitted lists."
    >
      <MembersClient
        currentUserId={user.id}
        actorRole={user.role}
        canAssignAdminRoles={can(user.role, "admins.manage")}
        initialSearch={q}
        initialFilter={filter}
        members={members.map((m) => ({
          id: m.id,
          name: m.name,
          email: m.email,
          phone: m.phone,
          role: m.role,
          blocked: m.blocked,
          deskPaymentAuthorized: m.deskPaymentAuthorized,
          membershipStatus: m.membership?.status ?? "PENDING",
          expiresAt: m.membership?.expiresAt ? m.membership.expiresAt.toISOString() : null,
          noShowCount: m.playerProfile?.noShowCount ?? 0,
          flaggedForReview: m.playerProfile?.flaggedForReview ?? false,
        }))}
      />
    </PortalShell>
  );
}
