import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { jsonError, requireAction } from "@/server/guards";

/**
 * Operational membership status lookup for Staff, Managers, and Owners.
 * Deliberately exposes only non-sensitive check-in attributes for Staff.
 */
export async function GET(request: Request) {
  try {
    await requireAction("customer.status_view");
    const { searchParams } = new URL(request.url);
    const query = (searchParams.get("q") ?? "").trim();

    const members = await prisma.user.findMany({
      where: query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { phone: { contains: query, mode: "insensitive" } },
            ],
          }
        : undefined,
      select: {
        id: true,
        name: true,
        blocked: true,
        membership: { select: { status: true, expiresAt: true } },
      },
      orderBy: { name: "asc" },
      take: 30,
    });

    return NextResponse.json({
      members: members.map((m) => ({
        id: m.id,
        name: m.name,
        blocked: m.blocked,
        membershipStatus: m.membership?.status ?? "PENDING",
        expiresAt: m.membership?.expiresAt ? m.membership.expiresAt.toISOString() : null,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
