import { NextResponse } from "next/server";
import { z } from "zod";
import { cleanText } from "@/domain/text";
import { prisma, type FacilityKind } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError } from "@/server/errors";
import { assertSameOrigin, jsonError, requireAction } from "@/server/guards";
import { notifyUsers } from "@/server/notifications";

const VALID_KINDS = new Set(["BADMINTON", "GYM", "TABLE_TENNIS", "YOGA", "BASKETBALL"]);

const schedulePatchSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  period: z.enum(["MORNING", "EVENING"]),
  opensAt: z.string().regex(/^\d{2}:\d{2}$/),
  closesAt: z.string().regex(/^\d{2}:\d{2}$/),
  provisional: z.boolean().optional(),
});

const facilityPatchSchema = z.object({
  closed: z.boolean().optional(),
  closedReason: z.string().trim().max(200).nullable().optional(),
  crowdLevel: z.string().trim().max(40).nullable().optional(),
  active: z.boolean().optional(),
  summary: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(5).max(1500).optional(),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .refine((v) => !v || /^(\/|https?:\/\/)/i.test(v), "Use https:// or a local / path.")
    .optional(),
  schedules: z.array(schedulePatchSchema).max(14).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ kind: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("facilities.manage");
    const { kind } = await context.params;
    const upper = kind.toUpperCase();
    if (!VALID_KINDS.has(upper)) throw new AppError("Facility not found.", 404);
    const body = facilityPatchSchema.parse(await request.json());

    const existing = await prisma.facility.findUniqueOrThrow({ where: { kind: upper as FacilityKind } });

    const facility = await prisma.facility.update({
      where: { kind: upper as FacilityKind },
      data: {
        ...(body.closed !== undefined ? { closed: body.closed } : {}),
        ...(body.closedReason !== undefined
          ? { closedReason: body.closedReason ? cleanText(body.closedReason, 200) : null }
          : {}),
        ...(body.crowdLevel !== undefined
          ? { crowdLevel: body.crowdLevel ? cleanText(body.crowdLevel, 40) : null }
          : {}),
        ...(body.active !== undefined ? { active: body.active } : {}),
        ...(body.summary !== undefined ? { summary: cleanText(body.summary, 200) } : {}),
        ...(body.description !== undefined ? { description: cleanText(body.description, 1500) } : {}),
        ...(body.imageUrl !== undefined ? { imageUrl: body.imageUrl || null } : {}),
      },
    });

    if (body.schedules && body.schedules.length > 0) {
      await prisma.$transaction(
        body.schedules.map((s) =>
          prisma.facilitySchedule.upsert({
            where: {
              facilityId_dayOfWeek_period: {
                facilityId: facility.id,
                dayOfWeek: s.dayOfWeek,
                period: s.period,
              },
            },
            update: {
              opensAt: s.opensAt,
              closesAt: s.closesAt,
              provisional: s.provisional ?? true,
            },
            create: {
              facilityId: facility.id,
              dayOfWeek: s.dayOfWeek,
              period: s.period,
              opensAt: s.opensAt,
              closesAt: s.closesAt,
              provisional: s.provisional ?? true,
            },
          }),
        ),
      );
    }

    await audit(
      actor.id,
      "facility.update",
      "Facility",
      facility.id,
      { kind: upper, scheduleUpdates: body.schedules?.length ?? 0 },
      {
        beforeState: {
          closed: existing.closed,
          closedReason: existing.closedReason,
          crowdLevel: existing.crowdLevel,
          summary: existing.summary,
          imageUrl: existing.imageUrl,
        },
        afterState: {
          closed: facility.closed,
          closedReason: facility.closedReason,
          crowdLevel: facility.crowdLevel,
          summary: facility.summary,
          imageUrl: facility.imageUrl,
        },
      },
    );

    if (body.closed !== undefined) {
      const members = await prisma.membership.findMany({
        where: { status: { in: ["ACTIVE", "EXPIRING_SOON"] } },
        select: { userId: true },
      });
      await notifyUsers(
        members.map((m) => m.userId),
        {
          type: "FACILITY_CLOSURE",
          title: body.closed ? `${facility.name} temporarily closed` : `${facility.name} reopened`,
          body: body.closed
            ? facility.closedReason || "Temporarily closed by stadium management."
            : "This facility is now open during operating hours.",
          href: "/portal/facilities",
        },
      );
    }

    return NextResponse.json({ facility });
  } catch (error) {
    return jsonError(error);
  }
}
