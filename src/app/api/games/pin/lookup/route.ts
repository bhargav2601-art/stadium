import { NextResponse } from "next/server";
import { z } from "zod";
import { lookupGameByPin } from "@/server/games";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireUser } from "@/server/guards";
import { rateLimit } from "@/server/rate-limit";

const pinLookupSchema = z.object({
  pin: z.string().trim().min(1, "Enter a 4–6 digit Room PIN.").max(12),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const ip = clientIpFromRequest(request);
    const limit = rateLimit(`pin-lookup:${user.id}:${ip}`, 12, 60_000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many PIN lookup attempts. Please wait a minute and try again." },
        { status: 429 },
      );
    }

    const body = pinLookupSchema.parse(await request.json());
    const game = await lookupGameByPin(user.id, body.pin);
    return NextResponse.json({ game });
  } catch (error) {
    return jsonError(error);
  }
}
