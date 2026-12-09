import { NextResponse } from "next/server";
import { z } from "zod";
import { updateStadiumEvent } from "@/server/events";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";

const updateEventSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  sport: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().min(5).max(1500).optional(),
  venue: z.string().trim().min(2).max(120).optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  endsAt: z.string().datetime({ offset: true }).optional(),
  registrationDeadline: z.string().datetime({ offset: true }).optional(),
  capacity: z.number().int().min(2).max(500).nullable().optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "CLOSED", "COMPLETED", "CANCELLED"]).optional(),
  announce: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("events.manage");
    const { id } = await context.params;
    const body = updateEventSchema.parse(await request.json());
    const event = await updateStadiumEvent(
      actor,
      id,
      {
        ...body,
        startsAt: body.startsAt ? new Date(body.startsAt) : undefined,
        endsAt: body.endsAt ? new Date(body.endsAt) : undefined,
        registrationDeadline: body.registrationDeadline ? new Date(body.registrationDeadline) : undefined,
      },
      clientIpFromRequest(request),
    );
    return NextResponse.json({ event });
  } catch (error) {
    return jsonError(error);
  }
}
