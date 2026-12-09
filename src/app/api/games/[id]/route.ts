import { NextResponse } from "next/server";
import { z } from "zod";
import { can } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { cancelGame, updateGameLifecycle, updateTeamApproval } from "@/server/games";
import { assertSameOrigin, jsonError, requireUser } from "@/server/guards";

const lifecycleSchema = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["START", "COMPLETE", "INCOMPLETE", "OPEN_REPLACEMENT"]) }),
  z.object({ action: z.literal("SET_TEAM_APPROVAL"), teamApproval: z.boolean() }),
]);

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser();
    const { id } = await context.params;
    const game = await prisma.game.findUnique({
      where: { id },
      include: {
        organizer: { select: { id: true, name: true, avatarUrl: true } },
        participants: {
          include: {
            user: {
              select: {
                id: true,
                name: true,
                avatarUrl: true,
                playerProfile: {
                  select: {
                    skillLevel: true,
                    playStyle: true,
                    preferredTime: true,
                    preferredGame: true,
                    intro: true,
                    noShowCount: true,
                  },
                },
              },
            },
          },
          orderBy: { joinedAt: "asc" },
        },
        waitlist: {
          include: { user: { select: { id: true, name: true } } },
          orderBy: { position: "asc" },
        },
        attendance: true,
      },
    });
    if (!game) return NextResponse.json({ error: "Game not found." }, { status: 404 });

    const isStaffOrAdmin = can(user.role, "courts.update") || can(user.role, "games.moderate");
    const isConfirmed =
      game.organizerId === user.id ||
      game.participants.some((p) => p.userId === user.id && p.status === "CONFIRMED");
    const canSeePin = isConfirmed || isStaffOrAdmin;

    return NextResponse.json({
      game: {
        ...game,
        roomPin: canSeePin ? game.roomPin : null,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    const body = lifecycleSchema.parse(await request.json());
    const game =
      body.action === "SET_TEAM_APPROVAL"
        ? await updateTeamApproval(user.id, user.role, id, body.teamApproval)
        : await updateGameLifecycle(user.id, user.role, id, body.action);
    return NextResponse.json({ game });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    const result = await cancelGame(user.id, user.role, id);
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
