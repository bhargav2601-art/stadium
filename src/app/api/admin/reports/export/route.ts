import { NextResponse } from "next/server";
import { can } from "@/domain/permissions";
import { buildCsv, buildXlsx } from "@/lib/export";
import { prisma } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { clientIpFromRequest, jsonError, requireUser } from "@/server/guards";

export async function GET(request: Request) {
  try {
    const actor = await requireUser();
    const { searchParams } = new URL(request.url);
    const dataset = searchParams.get("dataset") ?? "members";
    const format = (searchParams.get("format") ?? "csv").toLowerCase();
    if (format !== "csv" && format !== "xlsx") {
      throw new AppError("Unsupported export format. Use csv or xlsx.", 400);
    }

    let headers: string[] = [];
    let rows: Array<Array<unknown>> = [];
    let sheetName = "Export";

    if (dataset === "members") {
      if (!can(actor.role, "reports.view")) throw new ForbiddenError();
      const users = await prisma.user.findMany({
        include: { membership: true, playerProfile: true },
        orderBy: { createdAt: "desc" },
        take: 2000,
      });
      sheetName = "Members";
      headers = ["ID", "Name", "Email", "Phone", "Role", "Blocked", "Membership Status", "Expires At", "No-Shows", "Created At"];
      rows = users.map((u) => [
        u.id,
        u.name,
        u.email,
        u.phone ?? "",
        u.role,
        u.blocked ? "YES" : "NO",
        u.membership?.status ?? "PENDING",
        u.membership?.expiresAt ? u.membership.expiresAt.toISOString() : "",
        u.playerProfile?.noShowCount ?? 0,
        u.createdAt.toISOString(),
      ]);
    } else if (dataset === "payments" || dataset === "revenue") {
      if (!can(actor.role, "reports.financial")) {
        throw new ForbiddenError("Only the Owner can export financial payment reports.");
      }
      const payments = await prisma.payment.findMany({
        include: { user: { select: { name: true, email: true } } },
        orderBy: { createdAt: "desc" },
        take: 3000,
      });
      sheetName = "Payments";
      headers = [
        "Payment ID",
        "Member",
        "Email",
        "Purpose",
        "Method",
        "Provider",
        "Amount INR",
        "Status",
        "Receipt",
        "Reference",
        "Refund Method",
        "Refund Reference",
        "Created At",
      ];
      rows = payments.map((p) => [
        p.id,
        p.user.name,
        p.user.email,
        p.purpose,
        p.method,
        p.provider,
        Math.round(p.amountPaise / 100),
        p.status,
        p.receiptNumber ?? "",
        p.offlineReference ?? p.providerPaymentId ?? p.providerOrderId ?? "",
        p.refundMethod ?? "",
        p.refundReference ?? "",
        p.createdAt.toISOString(),
      ]);
    } else if (dataset === "games") {
      if (!can(actor.role, "reports.view")) throw new ForbiddenError();
      const games = await prisma.game.findMany({
        include: {
          organizer: { select: { name: true } },
          participants: { where: { status: "CONFIRMED" }, select: { id: true } },
        },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        take: 2000,
      });
      sheetName = "Games";
      headers = ["Game ID", "Sport", "Type", "Date", "Period", "Start Time", "Mode", "Status", "Organizer", "Players", "Max Players"];
      rows = games.map((g) => [
        g.id,
        g.sport,
        g.gameType,
        g.date.toISOString().slice(0, 10),
        g.period,
        g.startTime ?? "",
        g.joinMode,
        g.status,
        g.organizer.name,
        g.participants.length,
        g.maxPlayers,
      ]);
    } else {
      throw new AppError("Invalid export dataset.", 400);
    }

    await audit(
      actor.id,
      "report.export",
      "Report",
      dataset,
      { dataset, format, rowCount: rows.length },
      { ipAddress: clientIpFromRequest(request) },
    );

    const day = new Date().toISOString().slice(0, 10);
    if (format === "xlsx") {
      const buf = buildXlsx(sheetName, headers, rows);
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="aks-${dataset}-${day}.xlsx"`,
        },
      });
    }

    const csv = buildCsv(headers, rows);
    return new NextResponse(new Uint8Array(csv), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="aks-${dataset}-${day}.csv"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
