import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { updateStaffAccount } from "@/server/staff";

const updateStaffSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(20).nullable().optional(),
  role: z.enum(["MEMBER", "STAFF", "ADMINISTRATOR", "SUPER_ADMINISTRATOR"]).optional(),
  blocked: z.boolean().optional(),
  deactivatedReason: z.string().trim().max(200).nullable().optional(),
  deskPaymentAuthorized: z.boolean().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("admins.manage");
    const { id } = await context.params;
    const body = updateStaffSchema.parse(await request.json());
    const user = await updateStaffAccount(actor, id, body, clientIpFromRequest(request));
    return NextResponse.json({ user });
  } catch (error) {
    return jsonError(error);
  }
}
