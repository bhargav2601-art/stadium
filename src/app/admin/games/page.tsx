import { redirect } from "next/navigation";
import { GamesAdminClient } from "@/components/admin/GamesAdminClient";
import { PortalShell } from "@/components/layout/PortalShell";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/server/guards";

export const metadata = { title: "Games & Matchmaking Operations" };

export default async function AdminGamesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/admin/games");
  if (!can(user.role, "games.moderate")) redirect("/portal");

  const games = await prisma.game.findMany({
    include: {
      organizer: { select: { name: true } },
      participants: {
        where: { status: { in: ["CONFIRMED", "REQUESTED"] } },
        include: { user: { select: { id: true, name: true } } },
        orderBy: { joinedAt: "asc" },
      },
      waitlist: { where: { status: { in: ["WAITING", "OFFERED"] } }, select: { id: true } },
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    take: 100,
  });

  return (
    <PortalShell
      section="admin"
      role={user.role}
      title="Matchmaking & Game Operations"
      subtitle="Monitor active, upcoming, and historical games, review pending join requests, export game logs, and inspect Room PINs with full audit tracking. Physical courts stay first-come-first-served."
    >
      <GamesAdminClient
        games={games.map((g) => {
          const confirmed = g.participants.filter((p) => p.status === "CONFIRMED");
          const requested = g.participants.filter((p) => p.status === "REQUESTED");
          return {
            id: g.id,
            sport: g.sport,
            gameType: g.gameType,
            joinMode: g.joinMode,
            status: g.status,
            date: g.date.toISOString(),
            period: g.period,
            startTime: g.startTime,
            maxPlayers: g.maxPlayers,
            hasRoomPin: Boolean(g.roomPin),
            organizerName: g.organizer.name,
            confirmedPlayers: confirmed.map((p) => ({ id: p.id, name: p.user.name })),
            pendingRequests: requested.map((p) => ({ id: p.id, name: p.user.name })),
            waitlistCount: g.waitlist.length,
          };
        })}
      />
    </PortalShell>
  );
}
