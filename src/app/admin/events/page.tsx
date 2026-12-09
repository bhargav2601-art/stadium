import { redirect } from "next/navigation";
import { EventsAdminClient } from "@/components/admin/EventsAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can } from "@/domain/permissions";
import { getCurrentUser } from "@/server/guards";
import { listEvents } from "@/server/events";

export const metadata = { title: "Events & Tournaments" };

export default async function AdminEventsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/events");
  if (!can(user.role, "events.manage")) redirect("/portal");

  const events = await listEvents({ includeAllStatuses: true });

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Events & Tournaments"
      subtitle="Create stadium tournaments and community clinics, set registration deadlines, manage participant lists, and notify active members."
    >
      <EventsAdminClient
        events={events.map((e) => ({
          id: e.id,
          title: e.title,
          sport: e.sport,
          description: e.description,
          venue: e.venue,
          startsAt: e.startsAt.toISOString(),
          endsAt: e.endsAt.toISOString(),
          registrationDeadline: e.registrationDeadline.toISOString(),
          capacity: e.capacity,
          status: e.status,
          createdByName: e.createdBy.name,
          registrations: e.registrations.map((r) => ({
            id: r.id,
            userName: r.user.name,
            userEmail: r.user.email,
          })),
        }))}
      />
    </PortalShell>
  );
}
