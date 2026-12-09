import { NextResponse } from "next/server";
import { cancelEventRegistration, registerForEvent } from "@/server/events";
import { assertSameOrigin, jsonError, requireUser } from "@/server/guards";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    const registration = await registerForEvent(user.id, id);
    return NextResponse.json({ registration });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id } = await context.params;
    const registration = await cancelEventRegistration(user.id, id);
    return NextResponse.json({ registration });
  } catch (error) {
    return jsonError(error);
  }
}
