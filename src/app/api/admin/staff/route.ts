import { NextResponse } from "next/server";
import { z } from "zod";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { createStaffAccount } from "@/server/staff";

const createStaffSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().max(20).nullable().optional(),
  password: z.string().min(10).max(128),
  role: z.enum(["STAFF", "ADMINISTRATOR"]),
  deskPaymentAuthorized: z.boolean().optional(),
  facilityIds: z.array(z.string().min(1)).max(10).optional(),
});

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("staff.create");
    const body = createStaffSchema.parse(await request.json());
    const user = await createStaffAccount(actor, body, clientIpFromRequest(request));
    return NextResponse.json({ user }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
