import { NextResponse } from "next/server";
import { z } from "zod";
import { canAssignRole, canManageAccount } from "@/domain/permissions";
import { cleanText } from "@/domain/text";
import { prisma } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { extendExpiry } from "@/domain/membership";

const memberPatchSchema = z.object({
  blocked: z.boolean().optional(),
  deactivatedReason: z.string().trim().max(200).nullable().optional(),
  deskPaymentAuthorized: z.boolean().optional(),
  role: z.enum(["MEMBER", "STAFF", "ADMINISTRATOR", "SUPER_ADMINISTRATOR"]).optional(),
  membershipStatus: z.enum(["PENDING", "ACTIVE", "EXPIRING_SOON", "EXPIRED", "SUSPENDED", "CANCELLED"]).optional(),
  extendDays: z.number().int().min(1).max(365).optional(),
  clearFlag: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("members.manage");
    const { id } = await context.params;
    const body = memberPatchSchema.parse(await request.json());

    const target = await prisma.user.findUnique({
      where: { id },
      include: { membership: true, playerProfile: true },
    });
    if (!target) throw new AppError("Member not found.", 404);

    if (!canManageAccount(actor.role, target.role, actor.id === target.id)) {
      throw new ForbiddenError("You do not have permission to modify this account.");
    }

    if (body.role !== undefined && body.role !== target.role) {
      if (!canAssignRole(actor.role, target.role, body.role, actor.id === target.id)) {
        throw new ForbiddenError("You cannot assign that role to this account.");
      }
    }

    if (body.deskPaymentAuthorized !== undefined && actor.role !== "SUPER_ADMINISTRATOR") {
      throw new ForbiddenError("Only the Owner can grant or revoke desk payment authorization.");
    }

    const beforeState = {
      role: target.role,
      blocked: target.blocked,
      deactivatedReason: target.deactivatedReason,
      deskPaymentAuthorized: target.deskPaymentAuthorized,
      membershipStatus: target.membership?.status ?? null,
      membershipExpiresAt: target.membership?.expiresAt?.toISOString() ?? null,
      flaggedForReview: target.playerProfile?.flaggedForReview ?? false,
    };

    const nextDeactivatedReason =
      body.blocked === false
        ? null
        : body.deactivatedReason !== undefined
          ? body.deactivatedReason
            ? cleanText(body.deactivatedReason, 200)
            : null
          : undefined;

    await prisma.$transaction(async (tx) => {
      if (
        body.blocked !== undefined ||
        body.role !== undefined ||
        nextDeactivatedReason !== undefined ||
        body.deskPaymentAuthorized !== undefined
      ) {
        await tx.user.update({
          where: { id },
          data: {
            ...(body.blocked !== undefined ? { blocked: body.blocked } : {}),
            ...(nextDeactivatedReason !== undefined ? { deactivatedReason: nextDeactivatedReason } : {}),
            ...(body.deskPaymentAuthorized !== undefined
              ? { deskPaymentAuthorized: body.deskPaymentAuthorized }
              : {}),
            ...(body.role !== undefined ? { role: body.role } : {}),
          },
        });
        if (body.blocked) {
          await tx.session.deleteMany({ where: { userId: id } });
        }
      }

      if (body.clearFlag) {
        await tx.playerProfile.updateMany({
          where: { userId: id },
          data: { flaggedForReview: false },
        });
      }

      if (target.membership && (body.membershipStatus !== undefined || body.extendDays !== undefined)) {
        const now = new Date();
        const nextExpiry = body.extendDays
          ? extendExpiry(target.membership.expiresAt, now, body.extendDays)
          : target.membership.expiresAt;
        await tx.membership.update({
          where: { id: target.membership.id },
          data: {
            ...(body.membershipStatus ? { status: body.membershipStatus } : {}),
            ...(body.extendDays
              ? {
                  status: "ACTIVE",
                  startedAt: target.membership.startedAt ?? now,
                  expiresAt: nextExpiry,
                }
              : {}),
          },
        });
      }
    });

    const updated = await prisma.user.findUniqueOrThrow({
      where: { id },
      include: { membership: true, playerProfile: true },
    });

    await audit(actor.id, "member.update", "User", id, body, {
      beforeState,
      afterState: {
        role: updated.role,
        blocked: updated.blocked,
        deactivatedReason: updated.deactivatedReason,
        deskPaymentAuthorized: updated.deskPaymentAuthorized,
        membershipStatus: updated.membership?.status ?? null,
        membershipExpiresAt: updated.membership?.expiresAt?.toISOString() ?? null,
        flaggedForReview: updated.playerProfile?.flaggedForReview ?? false,
      },
      ipAddress: clientIpFromRequest(request),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
