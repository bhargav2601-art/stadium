import Link from "next/link";
import { PublicEventsClient } from "@/components/events/PublicEventsClient";
import { SectionHeader } from "@/components/ui/primitives";
import { listEvents } from "@/server/events";
import { getCurrentUser } from "@/server/guards";

export const dynamic = "force-dynamic";
export const metadata = { title: "Events & Tournaments" };

export default async function PublicEventsPage() {
  const [user, events] = await Promise.all([
    getCurrentUser().catch(() => null),
    listEvents({ includeAllStatuses: false }),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-8 px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          eyebrow="Community Calendar"
          title="Stadium Events & Tournaments"
          subtitle="Register for upcoming Badminton, Table Tennis, and Yoga community events included with your membership."
        />
        {!user ? (
          <Link
            href="/login?next=/events"
            className="inline-flex min-h-[42px] items-center rounded-xl bg-[var(--stadium-blue)] px-4 text-sm font-semibold text-white"
          >
            Sign in to Register
          </Link>
        ) : null}
      </div>

      <PublicEventsClient
        isSignedIn={Boolean(user)}
        currentUserId={user?.id ?? null}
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
          participantCount: e.registrations.length,
          registered: Boolean(user && e.registrations.some((r) => r.user.id === user.id)),
        }))}
      />
    </div>
  );
}
