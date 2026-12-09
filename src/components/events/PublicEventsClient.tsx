"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertBanner, Badge, Card, StatusPill } from "@/components/ui/primitives";
import { formatWhen } from "@/lib/format";

type PublicEventRow = {
  id: string;
  title: string;
  sport: string;
  description: string;
  venue: string;
  startsAt: string;
  endsAt: string;
  registrationDeadline: string;
  capacity: number | null;
  status: string;
  participantCount: number;
  registered: boolean;
};

export function PublicEventsClient({
  isSignedIn,
  events,
}: {
  isSignedIn: boolean;
  currentUserId: string | null;
  events: PublicEventRow[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function toggleRegistration(eventId: string, registered: boolean) {
    setFeedback(null);
    setBusyId(eventId);
    try {
      const res = await fetch(`/api/events/${eventId}/register`, {
        method: registered ? "DELETE" : "POST",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not update registration." });
        return;
      }
      setFeedback({
        tone: "success",
        text: registered ? "Event registration cancelled." : "You are registered for this event.",
      });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      {events.length === 0 ? (
        <Card>
          <p className="text-sm text-[var(--muted)]">
            No upcoming stadium tournaments or clinics are published yet. Check back soon!
          </p>
        </Card>
      ) : (
        events.map((ev) => (
          <Card key={ev.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-[var(--navy-900)]">{ev.title}</h2>
                  <Badge tone="navy">{ev.sport}</Badge>
                  <StatusPill status={ev.status} />
                </div>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {ev.venue} · {formatWhen(ev.startsAt)} – {formatWhen(ev.endsAt)} · Register by{" "}
                  {formatWhen(ev.registrationDeadline)}
                </p>
                <p className="mt-2 text-sm text-slate-700">{ev.description}</p>
                <p className="mt-2 text-xs font-semibold text-[var(--navy-900)]">
                  Registered: {ev.participantCount}
                  {ev.capacity ? ` / ${ev.capacity}` : ""}
                </p>
              </div>

              {isSignedIn && ev.status === "PUBLISHED" ? (
                <button
                  type="button"
                  disabled={busyId === ev.id}
                  onClick={() => toggleRegistration(ev.id, ev.registered)}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold ${
                    ev.registered
                      ? "border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                      : "bg-[var(--stadium-blue)] text-white hover:bg-[var(--stadium-blue-hover)]"
                  }`}
                >
                  {ev.registered ? "Cancel Registration" : "Register Now"}
                </button>
              ) : null}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
