import { NextResponse } from "next/server";
import { z } from "zod";
import { canManageAccount } from "@/domain/permissions";
import { prisma } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";

const assignmentSchema = z.object({
  userId: z.string().min(1),
  facilityId: z.string().min(1),
  action: z.enum(["ASSIGN", "REMOVE"]),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("staff.manage");
    const body = assignmentSchema.parse(await request.json());

    const target = await prisma.user.findUnique({ where: { id: body.userId }, select: { id: true, role: true } });
    if (!target) throw new AppError("Staff user not found.", 404);
    if (actor.role !== "SUPER_ADMINISTRATOR" && !canManageAccount(actor.role, target.role, actor.id === target.id)) {
      throw new ForbiddenError("Managers can only change facility assignments for Staff accounts.");
    }

    if (body.action === "ASSIGN") {
      await prisma.staffAssignment.upsert({
        where: { userId_facilityId: { userId: body.userId, facilityId: body.facilityId } },
        update: {},
        create: { userId: body.userId, facilityId: body.facilityId },
      });
    } else {
      await prisma.staffAssignment.deleteMany({
        where: { userId: body.userId, facilityId: body.facilityId },
      });
    }

    await audit(actor.id, "staff.assignment", "StaffAssignment", body.userId, body, {
      ipAddress: clientIpFromRequest(request),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
