"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertBanner, Badge, Card, StatusPill } from "@/components/ui/primitives";
import { formatWhen } from "@/lib/format";

type EventRow = {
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
  createdByName: string;
  registrations: Array<{ id: string; userName: string; userEmail: string }>;
};

export function EventsAdminClient({ events }: { events: EventRow[] }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [sport, setSport] = useState("BADMINTON");
  const [venue, setVenue] = useState("Main Indoor Arena");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [deadline, setDeadline] = useState("");
  const [capacity, setCapacity] = useState("32");
  const [status, setStatus] = useState<"DRAFT" | "PUBLISHED">("PUBLISHED");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch("/api/admin/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          sport,
          venue,
          description,
          startsAt: new Date(`${startsAt}:00+05:30`).toISOString(),
          endsAt: new Date(`${endsAt}:00+05:30`).toISOString(),
          registrationDeadline: new Date(`${deadline}:00+05:30`).toISOString(),
          capacity: capacity ? Number(capacity) : null,
          status,
          announce: status === "PUBLISHED",
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Could not create event." });
        return;
      }
      setTitle("");
      setDescription("");
      setFeedback({ tone: "success", text: "Event saved cleanly." });
      router.refresh();
    } catch {
      setFeedback({ tone: "error", text: "Network error." });
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(eventId: string, nextStatus: string) {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/events/${eventId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, announce: nextStatus === "PUBLISHED" }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setFeedback({ tone: "error", text: data.error || "Update failed." });
        return;
      }
      setFeedback({ tone: "success", text: `Event status updated to ${nextStatus}.` });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {feedback ? (
        <AlertBanner tone={feedback.tone === "error" ? "error" : "success"} title={feedback.text} />
      ) : null}

      <Card className="space-y-4">
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Create Event or Tournament</h2>
        <form onSubmit={handleCreate} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              type="text"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Event title (e.g. Monsoon Badminton Open)"
              className="sm:col-span-2 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              value={sport}
              onChange={(e) => setSport(e.target.value)}
              placeholder="Sport (e.g. BADMINTON)"
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-xs font-semibold text-slate-700">
              Starts (IST)
              <input
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Ends (IST)
              <input
                type="datetime-local"
                required
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Reg. Deadline (IST)
              <input
                type="datetime-local"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
              />
            </label>
            <label className="text-xs font-semibold text-slate-700">
              Venue & Capacity
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  required
                  value={venue}
                  onChange={(e) => setVenue(e.target.value)}
                  className="flex-1 rounded-xl border border-[var(--border)] bg-white px-2.5 py-2 text-sm"
                />
                <input
                  type="number"
                  min={2}
                  max={500}
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  placeholder="Cap"
                  className="w-20 rounded-xl border border-[var(--border)] bg-white px-2.5 py-2 text-sm"
                />
              </div>
            </label>
          </div>

          <textarea
            rows={3}
            required
            minLength={5}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Rules, eligibility, format, and reporting time..."
            className="w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
          />

          <div className="flex flex-wrap items-center gap-3">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as "DRAFT" | "PUBLISHED")}
              className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-medium"
            >
              <option value="PUBLISHED">Publish & Notify Members</option>
              <option value="DRAFT">Save as Draft</option>
            </select>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] rounded-xl bg-[var(--stadium-blue)] px-5 text-sm font-semibold text-white hover:bg-[var(--stadium-blue-hover)]"
            >
              Create Event
            </button>
          </div>
        </form>
      </Card>

      <div className="space-y-3">
        {events.map((ev) => (
          <Card key={ev.id} className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-[var(--navy-900)]">{ev.title}</h3>
                  <Badge tone="navy">{ev.sport}</Badge>
                  <StatusPill status={ev.status} />
                </div>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  {ev.venue} · {formatWhen(ev.startsAt)} → {formatWhen(ev.endsAt)} · Deadline:{" "}
                  {formatWhen(ev.registrationDeadline)}
                </p>
                <p className="mt-1 text-sm text-slate-700">{ev.description}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Status for ${ev.title}`}
                  value={ev.status}
                  disabled={busy}
                  onChange={(e) => updateStatus(ev.id, e.target.value)}
                  className="rounded-lg border border-[var(--border)] bg-white px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="DRAFT">DRAFT</option>
                  <option value="PUBLISHED">PUBLISHED</option>
                  <option value="CLOSED">CLOSED</option>
                  <option value="COMPLETED">COMPLETED</option>
                  <option value="CANCELLED">CANCELLED</option>
                </select>
              </div>
            </div>

            <div className="border-t border-[var(--border)] pt-2 text-xs text-slate-600">
              <span className="font-semibold text-[var(--navy-900)]">
                Participants ({ev.registrations.length}
                {ev.capacity ? `/${ev.capacity}` : ""}):
              </span>{" "}
              {ev.registrations.length === 0
                ? "No registrations yet."
                : ev.registrations.map((r) => `${r.userName} (${r.userEmail})`).join(", ")}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
