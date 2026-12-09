import { NextResponse } from "next/server";
import { z } from "zod";
import { createStadiumEvent, listEvents } from "@/server/events";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";

const eventSchema = z.object({
  title: z.string().trim().min(3).max(120),
  sport: z.string().trim().min(2).max(60),
  description: z.string().trim().min(5).max(1500),
  venue: z.string().trim().min(2).max(120),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  registrationDeadline: z.string().datetime({ offset: true }),
  capacity: z.number().int().min(2).max(500).nullable().optional(),
  status: z.enum(["DRAFT", "PUBLISHED", "CLOSED", "COMPLETED", "CANCELLED"]).optional(),
  announce: z.boolean().optional(),
});

export async function GET() {
  try {
    await requireAction("events.manage");
    const events = await listEvents({ includeAllStatuses: true });
    return NextResponse.json({ events });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("events.manage");
    const body = eventSchema.parse(await request.json());
    const event = await createStadiumEvent(
      actor,
      {
        ...body,
        startsAt: new Date(body.startsAt),
        endsAt: new Date(body.endsAt),
        registrationDeadline: new Date(body.registrationDeadline),
      },
      clientIpFromRequest(request),
    );
    return NextResponse.json({ event }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
