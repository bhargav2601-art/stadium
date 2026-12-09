import { NextResponse } from "next/server";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireUser } from "@/server/guards";

/** Reveals a game's Room PIN only for authorized operational oversight and records an audit entry. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireUser();
    if (!can(actor.role, "games.moderate") && !can(actor.role, "attendance.view")) {
      throw new ForbiddenError("Not authorized to inspect game Room PINs.");
    }
    const { id } = await context.params;
    const game = await prisma.game.findUnique({
      where: { id },
      select: { id: true, sport: true, roomPin: true, status: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    if (actor.role === "STAFF" && (actor.assignedFacilityKinds?.length ?? 0) > 0) {
      if (!actor.assignedFacilityKinds.includes(game.sport)) {
        throw new ForbiddenError("You are not assigned to inspect Room PINs for this sport.");
      }
    }

    await audit(
      actor.id,
      "game.pin_reveal",
      "Game",
      game.id,
      { sport: game.sport, status: game.status },
      { ipAddress: clientIpFromRequest(request) },
    );

    return NextResponse.json({ roomPin: game.roomPin });
  } catch (error) {
    return jsonError(error);
  }
}
