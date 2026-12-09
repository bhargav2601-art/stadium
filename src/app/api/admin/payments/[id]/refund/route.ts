import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { refundPayment } from "@/server/payments";

const refundSchema = z.object({
  reason: z.string().trim().min(5).max(200),
  refundReference: z.string().trim().max(120).optional(),
  revokeMembership: z.boolean().optional(),
  useProviderApi: z.boolean().optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("payments.refund");
    const { id } = await context.params;
    const body = refundSchema.parse(await request.json());
    const payment = await refundPayment(actor.id, actor.role, id, {
      ...body,
      ipAddress: clientIpFromRequest(request),
    });
    return NextResponse.json({ payment });
  } catch (error) {
    return jsonError(error);
  }
}
