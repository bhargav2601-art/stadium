import { redirect } from "next/navigation";
import { StaffAdminClient } from "@/components/admin/StaffAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Staff Management" };

export default async function AdminStaffPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/staff");
  if (!can(user.role, "staff.create")) redirect("/admin");

  const [staffUsers, facilities, staffLogs] = await Promise.all([
    prisma.user.findMany({
      where: { role: { in: ["STAFF", "ADMINISTRATOR", "SUPER_ADMINISTRATOR"] } },
      include: {
        staffAssignments: { include: { facility: { select: { id: true, name: true, kind: true } } } },
      },
      orderBy: [{ role: "desc" }, { name: "asc" }],
    }),
    prisma.facility.findMany({ select: { id: true, name: true, kind: true }, orderBy: { kind: "asc" } }),
    prisma.adminAuditLog.findMany({
      where: {
        OR: [
          { action: { startsWith: "staff." } },
          { actor: { role: { in: ["STAFF", "ADMINISTRATOR"] } } },
        ],
      },
      include: { actor: { select: { name: true, role: true } } },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Staff & Manager Accounts"
      subtitle="Owner-only tools to create staff/manager logins, assign facilities, delegate desk payment verification, reset passwords, and inspect staff activity logs."
    >
      <StaffAdminClient
        currentUserId={user.id}
        facilities={facilities}
        staffUsers={staffUsers.map((s) => ({
          id: s.id,
          name: s.name,
          email: s.email,
          phone: s.phone,
          role: s.role,
          blocked: s.blocked,
          deactivatedReason: s.deactivatedReason,
          deskPaymentAuthorized: s.deskPaymentAuthorized,
          assignments: s.staffAssignments.map((a) => ({
            facilityId: a.facility.id,
            facilityName: a.facility.name,
          })),
        }))}
        staffLogs={staffLogs.map((l) => ({
          id: l.id,
          actorName: l.actor.name,
          actorRole: l.actor.role,
          action: l.action,
          entity: l.entity,
          entityId: l.entityId,
          ipAddress: l.ipAddress,
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </PortalShell>
  );
}
