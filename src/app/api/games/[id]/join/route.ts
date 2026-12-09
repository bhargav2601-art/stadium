import { NextResponse } from "next/server";
import { z } from "zod";
import { joinGame } from "@/server/games";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireUser } from "@/server/guards";
import { rateLimit } from "@/server/rate-limit";

const joinBodySchema = z.object({
  requestOnly: z.boolean().optional(),
  roomPin: z.string().trim().max(12).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    let parsed: z.infer<typeof joinBodySchema> = {};
    try {
      const raw = await request.text();
      if (raw.trim()) {
        parsed = joinBodySchema.parse(JSON.parse(raw));
      }
    } catch (error) {
      if (error instanceof z.ZodError) throw error;
    }

    if (parsed.roomPin !== undefined) {
      const ip = clientIpFromRequest(request);
      const limit = rateLimit(`pin-join:${user.id}:${ip}`, 12, 60_000);
      if (!limit.ok) {
        return NextResponse.json(
          { error: "Too many PIN join attempts. Please wait a minute and try again." },
          { status: 429 },
        );
      }
    }

    const result = await joinGame(user.id, id, {
      requestOnly: parsed.requestOnly,
      roomPin: parsed.roomPin,
    });
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
