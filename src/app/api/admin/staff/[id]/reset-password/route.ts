import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError } from "@/server/errors";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { rateLimit } from "@/server/rate-limit";
import { resetStaffPassword } from "@/server/staff";

const resetSchema = z.object({
  password: z.string().min(10).max(128),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("staff.reset_password");
    const ip = clientIpFromRequest(request);
    const limited = rateLimit(`staff-pw-reset:${actor.id}:${ip}`, 10, 15 * 60 * 1000);
    if (!limited.ok) {
      throw new AppError("Too many password resets triggered. Please wait a few minutes.", 429);
    }
    const { id } = await context.params;
    const body = resetSchema.parse(await request.json());
    const result = await resetStaffPassword(actor, id, body.password, ip);
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
