import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PortalShell } from "@/components/layout/PortalShell";
import { Badge, Card, StatCard, StatusPill } from "@/components/ui/primitives";
import { can, roleLabel } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { formatDay, formatInr, formatWhen } from "@/lib/format";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Member Detail" };

export default async function AdminMemberDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await getCurrentUser();
  if (!actor) redirect("/login?next=/admin/members");
  if (!can(actor.role, "members.manage")) redirect("/portal");

  const { id } = await params;
  const member = await prisma.user.findUnique({
    where: { id },
    include: {
      membership: true,
      playerProfile: true,
      payments: { orderBy: { createdAt: "desc" }, take: 30 },
      participations: {
        include: {
          game: { select: { id: true, sport: true, gameType: true, date: true, period: true, status: true } },
        },
        orderBy: { joinedAt: "desc" },
        take: 25,
      },
      checkIns: {
        include: { facility: { select: { name: true } } },
        orderBy: { checkedInAt: "desc" },
        take: 20,
      },
    },
  });

  if (!member) notFound();

  const totalPaidPaise = member.payments
    .filter((p) => p.status === "PAID")
    .reduce((acc, p) => acc + p.amountPaise, 0);

  return (
    <PortalShell
      section="admin"
      role={actor.role}
      title={member.name}
      subtitle={`${member.email}${member.phone ? ` · ${member.phone}` : ""} · Customer Profile, Membership & History`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="navy">{roleLabel(member.role)}</Badge>
          <StatusPill status={member.membership?.status ?? "PENDING"} />
          {member.blocked ? <Badge tone="red">BLOCKED / DEACTIVATED</Badge> : null}
          {member.deactivatedReason ? (
            <span className="text-xs text-rose-700">Reason: {member.deactivatedReason}</span>
          ) : null}
        </div>
        <Link
          href="/admin/members"
          className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border)] bg-white px-3.5 text-xs font-semibold text-[var(--navy-900)] hover:border-[var(--stadium-blue)]"
        >
          ← Back to Members
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Membership Status"
          value={member.membership?.status ?? "PENDING"}
          hint={
            member.membership?.expiresAt
              ? `Expires ${formatWhen(member.membership.expiresAt)}`
              : "No expiry set"
          }
          accent
        />
        <StatCard
          label="Total Paid Revenue"
          value={formatInr(totalPaidPaise)}
          hint={`${member.payments.length} payment record(s)`}
        />
        <StatCard
          label="Games Joined"
          value={member.participations.length}
          hint={`No-shows: ${member.playerProfile?.noShowCount ?? 0}`}
        />
        <StatCard
          label="Facility Check-Ins"
          value={member.checkIns.length}
          hint={`Joined ${formatWhen(member.createdAt)}`}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="text-lg font-bold text-[var(--navy-900)]">Payment & Renewal History</h2>
          <div className="mt-4 space-y-2.5">
            {member.payments.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No payments recorded yet.</p>
            ) : (
              member.payments.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <p className="font-semibold text-[var(--navy-900)]">
                      {p.purpose} · {formatInr(p.amountPaise)}
                    </p>
                    <p className="text-xs text-[var(--muted)]">
                      {p.method} · {p.provider} · {formatWhen(p.createdAt)}
                      {p.receiptNumber ? ` · ${p.receiptNumber}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={p.status} />
                    {p.receiptNumber ? (
                      <Link
                        href={`/portal/receipts/${p.id}`}
                        className="text-xs font-semibold text-[var(--stadium-blue)] hover:underline"
                      >
                        Receipt
                      </Link>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card>
          <h2 className="text-lg font-bold text-[var(--navy-900)]">Game & Booking History</h2>
          <div className="mt-4 space-y-2.5">
            {member.participations.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">No game participations recorded.</p>
            ) : (
              member.participations.map((part) => (
                <div
                  key={part.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2.5 text-sm"
                >
                  <div>
                    <Link
                      href={`/portal/games/${part.game.id}`}
                      className="font-semibold text-[var(--navy-900)] hover:underline"
                    >
                      {part.game.sport.replace("_", " ")} · {part.game.gameType}
                    </Link>
                    <p className="text-xs text-[var(--muted)]">
                      {formatDay(part.game.date)} · {part.game.period} · Participant: {part.status}
                    </p>
                  </div>
                  <StatusPill status={part.game.status} />
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <Card>
        <h2 className="text-lg font-bold text-[var(--navy-900)]">Recent Physical Check-Ins</h2>
        <div className="mt-4 space-y-2">
          {member.checkIns.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">No physical check-ins recorded.</p>
          ) : (
            member.checkIns.map((ci) => (
              <div
                key={ci.id}
                className="flex items-center justify-between rounded-xl border border-[var(--border)] px-3.5 py-2 text-sm"
              >
                <span className="font-medium text-[var(--navy-900)]">{ci.facility.name}</span>
                <span className="text-xs text-[var(--muted)]">
                  In: {formatWhen(ci.checkedInAt)}
                  {ci.checkedOutAt ? ` · Out: ${formatWhen(ci.checkedOutAt)}` : " · Active inside"}
                </span>
              </div>
            ))
          )}
        </div>
      </Card>
    </PortalShell>
  );
}
