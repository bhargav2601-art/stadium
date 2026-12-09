import { NextResponse } from "next/server";
import { removeParticipant } from "@/server/games";
import { assertSameOrigin, jsonError, requireUser } from "@/server/guards";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; participantId: string }> },
) {
  try {
    assertSameOrigin(request);
    const user = await requireUser();
    const { id, participantId } = await context.params;
    const result = await removeParticipant(user.id, user.role, id, participantId);
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
