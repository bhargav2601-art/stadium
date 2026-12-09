import { redirect } from "next/navigation";
import { AuditLogsClient } from "@/components/admin/AuditLogsClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can, roleLabel } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Activity Audit Logs" };

export default async function AdminAuditPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/audit");
  if (!can(user.role, "audit.read")) redirect("/admin");

  const logs = await prisma.adminAuditLog.findMany({
    include: { actor: { select: { name: true, email: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: 150,
  });

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Administrative Activity Logs"
      subtitle="Owner-only audit trail recording actor, action, affected entity, sanitized before/after diffs, IP address, and timestamp."
    >
      <AuditLogsClient
        logs={logs.map((l) => ({
          id: l.id,
          actorName: l.actor.name,
          actorEmail: l.actor.email,
          actorRole: roleLabel(l.actor.role),
          action: l.action,
          entity: l.entity,
          entityId: l.entityId,
          ipAddress: l.ipAddress,
          metadata: JSON.stringify(l.metadata),
          beforeState: l.beforeState ? JSON.stringify(l.beforeState) : null,
          afterState: l.afterState ? JSON.stringify(l.afterState) : null,
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </PortalShell>
  );
}
