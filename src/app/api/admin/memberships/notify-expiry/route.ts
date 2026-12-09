import { NextResponse } from "next/server";
import { audit } from "@/server/audit";
import { assertSameOrigin, clientIpFromRequest, jsonError, requireAction } from "@/server/guards";
import { sendExpiryReminderNotifications } from "@/server/membership";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const actor = await requireAction("members.manage");
    const result = await sendExpiryReminderNotifications();
    await audit(actor.id, "membership.notify_expiry", "Membership", "batch", result, {
      ipAddress: clientIpFromRequest(request),
    });
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
