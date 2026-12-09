import { NextResponse } from "next/server";
import { signaturesMatch } from "@/domain/payments";
import { processGameRemindersAndExpiries } from "@/server/games";
import { jsonError } from "@/server/guards";
import { sendExpiryReminderNotifications } from "@/server/membership";

export async function POST(request: Request) {
  try {
    const secret = process.env.CRON_SECRET?.trim();
    if (!secret) {
      return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 500 });
    }
    const auth = request.headers.get("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token || !signaturesMatch(secret, token)) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const [gameSummary, expirySummary] = await Promise.all([
      processGameRemindersAndExpiries(),
      sendExpiryReminderNotifications(),
    ]);
    return NextResponse.json({ ...gameSummary, membershipExpiry: expirySummary });
  } catch (error) {
    return jsonError(error);
  }
}
