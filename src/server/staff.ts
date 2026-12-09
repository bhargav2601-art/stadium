import { can, type Role } from "@/domain/permissions";
import { cleanText } from "@/domain/text";
import { prisma } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { hashPassword } from "@/server/passwords";

export async function createStaffAccount(
  actor: { id: string; role: Role },
  input: {
    name: string;
    email: string;
    phone?: string | null;
    password: string;
    role: "STAFF" | "ADMINISTRATOR";
    deskPaymentAuthorized?: boolean;
    facilityIds?: string[];
  },
  ipAddress?: string,
) {
  if (!can(actor.role, "staff.create")) {
    throw new ForbiddenError("Only the Owner can create staff or manager accounts.");
  }

  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError("Enter a valid email address.");
  }
  const name = cleanText(input.name, 80);
  if (name.length < 2) {
    throw new AppError("Staff member name must be at least 2 characters.");
  }
  if (input.password.length < 10) {
    throw new AppError("Staff passwords must be at least 10 characters.");
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AppError("An account with this email address already exists.", 409);
  }

  const passwordHash = await hashPassword(input.password);
  const phone = input.phone ? cleanText(input.phone, 20) : null;
  const deskPay = input.role === "STAFF" ? Boolean(input.deskPaymentAuthorized) : false;

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        name,
        phone,
        passwordHash,
        role: input.role,
        deskPaymentAuthorized: deskPay,
        playerProfile: { create: { sports: ["badminton"] } },
        membership: { create: { status: "ACTIVE", startedAt: new Date(), expiresAt: null } },
        notificationPreference: { create: {} },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        blocked: true,
        deskPaymentAuthorized: true,
        createdAt: true,
      },
    });

    if (input.facilityIds && input.facilityIds.length > 0) {
      const uniqueIds = [...new Set(input.facilityIds)];
      await tx.staffAssignment.createMany({
        data: uniqueIds.map((facilityId) => ({ userId: user.id, facilityId })),
        skipDuplicates: true,
      });
    }

    await audit(
      actor.id,
      "staff.create",
      "User",
      user.id,
      {
        role: user.role,
        deskPaymentAuthorized: user.deskPaymentAuthorized,
        facilityCount: input.facilityIds?.length ?? 0,
      },
      {
        afterState: {
          name: user.name,
          email: user.email,
          role: user.role,
          deskPaymentAuthorized: user.deskPaymentAuthorized,
        },
        ipAddress,
        db: tx,
      },
    );

    return user;
  });

  return created;
}

export async function updateStaffAccount(
  actor: { id: string; role: Role },
  targetId: string,
  input: {
    name?: string;
    phone?: string | null;
    role?: "MEMBER" | "STAFF" | "ADMINISTRATOR" | "SUPER_ADMINISTRATOR";
    blocked?: boolean;
    deactivatedReason?: string | null;
    deskPaymentAuthorized?: boolean;
  },
  ipAddress?: string,
) {
  if (!can(actor.role, "admins.manage")) {
    throw new ForbiddenError("Only the Owner can edit staff or manager profiles.");
  }
  if (actor.id === targetId && (input.blocked !== undefined || input.role !== undefined)) {
    throw new ForbiddenError("You cannot alter your own role or block status.");
  }

  const target = await prisma.user.findUnique({ where: { id: targetId } });
  if (!target) throw new AppError("Account not found.", 404);

  const beforeState = {
    name: target.name,
    phone: target.phone,
    role: target.role,
    blocked: target.blocked,
    deactivatedReason: target.deactivatedReason,
    deskPaymentAuthorized: target.deskPaymentAuthorized,
  };

  const nextName = input.name !== undefined ? cleanText(input.name, 80) : undefined;
  if (nextName !== undefined && nextName.length < 2) {
    throw new AppError("Name must be at least 2 characters.");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: targetId },
      data: {
        ...(nextName !== undefined ? { name: nextName } : {}),
        ...(input.phone !== undefined ? { phone: input.phone ? cleanText(input.phone, 20) : null } : {}),
        ...(input.role !== undefined ? { role: input.role } : {}),
        ...(input.blocked !== undefined ? { blocked: input.blocked } : {}),
        ...(input.blocked === false
          ? { deactivatedReason: null }
          : input.deactivatedReason !== undefined
            ? { deactivatedReason: input.deactivatedReason ? cleanText(input.deactivatedReason, 200) : null }
            : {}),
        ...(input.deskPaymentAuthorized !== undefined
          ? { deskPaymentAuthorized: input.deskPaymentAuthorized }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        blocked: true,
        deactivatedReason: true,
        deskPaymentAuthorized: true,
      },
    });

    if (input.blocked) {
      await tx.session.deleteMany({ where: { userId: targetId } });
    }

    await audit(
      actor.id,
      "staff.update",
      "User",
      targetId,
      { fieldsUpdated: Object.keys(input) },
      { beforeState, afterState: user, ipAddress, db: tx },
    );

    return user;
  });

  return updated;
}

export async function resetStaffPassword(
  actor: { id: string; role: Role },
  targetId: string,
  newPassword: string,
  ipAddress?: string,
) {
  if (!can(actor.role, "staff.reset_password")) {
    throw new ForbiddenError("Only the Owner can reset staff or manager passwords.");
  }
  if (actor.id === targetId) {
    throw new ForbiddenError("Use your own Change Password flow to rotate Owner credentials.");
  }
  if (newPassword.length < 10) {
    throw new AppError("Temporary staff password must be at least 10 characters.");
  }

  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, role: true } });
  if (!target) throw new AppError("Target account not found.", 404);
  if (target.role === "SUPER_ADMINISTRATOR") {
    throw new ForbiddenError("Owner credentials cannot be reset from staff tools.");
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: targetId }, data: { passwordHash } });
    await tx.session.deleteMany({ where: { userId: targetId } });
    await audit(
      actor.id,
      "staff.password_reset",
      "User",
      targetId,
      { targetRole: target.role, sessionsRevoked: true },
      { ipAddress, db: tx },
    );
  });

  return { ok: true };
}
