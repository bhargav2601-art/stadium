import { redirect } from "next/navigation";
import { PortalShell } from "@/components/layout/PortalShell";
import { FacilitiesAdminClient } from "@/components/admin/FacilitiesAdminClient";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Facilities, Courts & Schedules" };

export default async function AdminFacilitiesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/facilities");
  if (!can(user.role, "facilities.manage")) redirect("/portal");

  const staffRoleFilter: Array<"STAFF" | "ADMINISTRATOR" | "SUPER_ADMINISTRATOR"> =
    user.role === "SUPER_ADMINISTRATOR" ? ["STAFF", "ADMINISTRATOR", "SUPER_ADMINISTRATOR"] : ["STAFF"];

  const [facilities, staffUsers, assignments] = await Promise.all([
    prisma.facility.findMany({
      include: {
        courts: { orderBy: { code: "asc" } },
        schedules: { orderBy: [{ dayOfWeek: "asc" }, { period: "asc" }] },
      },
      orderBy: { kind: "asc" },
    }),
    prisma.user.findMany({
      where: { role: { in: staffRoleFilter }, blocked: false },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
    prisma.staffAssignment.findMany({
      include: {
        user: { select: { name: true } },
        facility: { select: { name: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Facilities, Courts & Operating Hours"
      subtitle="Configure facility details, operating hours, court maintenance statuses, closures, and staff facility assignments."
    >
      <FacilitiesAdminClient
        facilities={facilities.map((f) => ({
          id: f.id,
          kind: f.kind,
          name: f.name,
          summary: f.summary,
          description: f.description,
          imageUrl: f.imageUrl,
          closed: f.closed,
          closedReason: f.closedReason,
          crowdLevel: f.crowdLevel,
          courts: f.courts.map((c) => ({
            id: c.id,
            code: c.code,
            name: c.name,
            status: c.status,
            statusNote: c.statusNote,
          })),
          schedules: f.schedules.map((s) => ({
            dayOfWeek: s.dayOfWeek,
            period: s.period,
            opensAt: s.opensAt,
            closesAt: s.closesAt,
            provisional: s.provisional,
          })),
        }))}
        staffUsers={staffUsers}
        assignments={assignments.map((a) => ({
          id: a.id,
          userId: a.userId,
          facilityId: a.facilityId,
          userName: a.user.name,
          facilityName: a.facility.name,
        }))}
      />
    </PortalShell>
  );
}
