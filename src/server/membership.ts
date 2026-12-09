import { canUseFacilities, extendExpiry, paymentPurpose, resolveMembershipStatus } from "@/domain/membership";
import { prisma } from "@/lib/db";
import type { Tx } from "@/lib/db";
import { AppError } from "@/server/errors";
import { getSettings } from "@/server/settings";
import { notifyUsers } from "@/server/notifications";

export async function syncMembership(userId: string, tx: Tx | typeof prisma = prisma) {
  const membership = await tx.membership.findUnique({ where: { userId } });
  if (!membership) return null;
  const settings = await getSettings(tx);
  const status = resolveMembershipStatus({
    status: membership.status,
    expiresAt: membership.expiresAt,
    now: new Date(),
    soonDays: Number(settings["membership.expiry_soon_days"]),
    graceDays: Number(settings["membership.grace_days"]),
  });
  if (status === membership.status) return membership;
  return tx.membership.update({ where: { id: membership.id }, data: { status } });
}

export async function requirePlayableMembership(userId: string, tx: Tx | typeof prisma = prisma) {
  const membership = await syncMembership(userId, tx);
  if (!membership || !canUseFacilities(membership.status)) {
    throw new AppError("An active membership is required for this. Pending, expired, suspended, and cancelled memberships cannot join.");
  }
  return membership;
}

export async function activateMembership(input: {
  tx: Tx;
  membershipId: string;
  periodDays: number;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const membership = await input.tx.membership.findUniqueOrThrow({ where: { id: input.membershipId } });
  if (membership.status === "SUSPENDED") {
    throw new AppError("This membership is suspended. An administrator has to lift the suspension before it can be renewed.");
  }
  const settings = await getSettings(input.tx);
  const expiresAt = extendExpiry(membership.expiresAt, now, input.periodDays);
  const status = resolveMembershipStatus({
    status: "ACTIVE",
    expiresAt,
    now,
    soonDays: Number(settings["membership.expiry_soon_days"]),
    graceDays: Number(settings["membership.grace_days"]),
  });
  return input.tx.membership.update({
    data: {
      status,
      startedAt: membership.startedAt ?? now,
      expiresAt,
    },
    where: { id: membership.id },
  });
}

export function purposeFor(startedAt: Date | null) {
  return paymentPurpose(startedAt);
}

/** Syncs expiring/expired memberships and dispatches deduplicated daily reminder notifications. */
export async function sendExpiryReminderNotifications() {
  const settings = await getSettings();
  const soonDays = Number(settings["membership.expiry_soon_days"]);
  const graceDays = Number(settings["membership.grace_days"]);
  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);

  const memberships = await prisma.membership.findMany({
    where: { status: { in: ["ACTIVE", "EXPIRING_SOON"] }, expiresAt: { not: null } },
    select: { id: true, userId: true, status: true, expiresAt: true },
  });

  let notified = 0;
  for (const m of memberships) {
    const resolved = resolveMembershipStatus({
      status: m.status,
      expiresAt: m.expiresAt,
      now,
      soonDays,
      graceDays,
    });
    if (resolved !== m.status) {
      await prisma.membership.update({ where: { id: m.id }, data: { status: resolved } });
    }
    if ((resolved === "EXPIRING_SOON" || resolved === "EXPIRED") && m.expiresAt) {
      const expiryLabel = m.expiresAt.toLocaleDateString("en-IN", {
        dateStyle: "medium",
        timeZone: "Asia/Kolkata",
      });
      const res = await notifyUsers([m.userId], {
        type: "MEMBERSHIP_EXPIRY",
        title:
          resolved === "EXPIRED"
            ? "Your stadium membership has expired"
            : "Your stadium membership expires soon",
        body:
          resolved === "EXPIRED"
            ? `Your membership expired on ${expiryLabel}. Renew in Member Portal to keep court and matchmaking access.`
            : `Your membership expires on ${expiryLabel}. Renew early so your uninterrupted play days roll forward cleanly.`,
        href: "/portal/membership",
        dedupeKey: `expiry:${m.id}:${resolved}:${dayKey}`,
      });
      notified += res.created;
    }
  }
  return { checked: memberships.length, notified };
}
