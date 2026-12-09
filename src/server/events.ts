import { can, type Role } from "@/domain/permissions";
import { cleanText } from "@/domain/text";
import { prisma, type EventStatus } from "@/lib/db";
import { audit } from "@/server/audit";
import { AppError, ForbiddenError } from "@/server/errors";
import { requirePlayableMembership } from "@/server/membership";
import { notifyUsers } from "@/server/notifications";

export async function listEvents(options?: { includeAllStatuses?: boolean }) {
  return prisma.stadiumEvent.findMany({
    where: options?.includeAllStatuses ? undefined : { status: { in: ["PUBLISHED", "CLOSED", "COMPLETED"] } },
    include: {
      createdBy: { select: { name: true } },
      registrations: {
        where: { cancelledAt: null },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { startsAt: "asc" },
  });
}

export async function createStadiumEvent(
  actor: { id: string; role: Role },
  input: {
    title: string;
    sport: string;
    description: string;
    venue: string;
    startsAt: Date;
    endsAt: Date;
    registrationDeadline: Date;
    capacity?: number | null;
    status?: EventStatus;
    announce?: boolean;
  },
  ipAddress?: string,
) {
  if (!can(actor.role, "events.manage")) {
    throw new ForbiddenError("Only management can create stadium events.");
  }
  const title = cleanText(input.title, 120);
  const sport = cleanText(input.sport, 60);
  const venue = cleanText(input.venue, 120);
  const description = cleanText(input.description, 1500);
  if (title.length < 3 || sport.length < 2 || venue.length < 2) {
    throw new AppError("Enter valid event title, sport, and venue.");
  }
  if (input.endsAt <= input.startsAt) {
    throw new AppError("Event end time must be after start time.");
  }
  if (input.registrationDeadline > input.startsAt) {
    throw new AppError("Registration deadline must be before the event starts.");
  }

  const status = input.status ?? "DRAFT";
  const event = await prisma.$transaction(async (tx) => {
    const created = await tx.stadiumEvent.create({
      data: {
        title,
        sport,
        description,
        venue,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        registrationDeadline: input.registrationDeadline,
        capacity: input.capacity ?? null,
        status,
        createdById: actor.id,
      },
    });
    await audit(
      actor.id,
      "event.create",
      "StadiumEvent",
      created.id,
      { title, sport, status },
      { afterState: { title, sport, venue, status, capacity: created.capacity }, ipAddress, db: tx },
    );
    return created;
  });

  if (status === "PUBLISHED" && input.announce !== false) {
    const members = await prisma.membership.findMany({
      where: { status: { in: ["ACTIVE", "EXPIRING_SOON"] } },
      select: { userId: true },
    });
    await notifyUsers(
      members.map((m) => m.userId),
      {
        type: "EVENT_ANNOUNCEMENT",
        title: `New Stadium Event: ${event.title}`,
        body: `${event.sport} at ${event.venue}. Register before ${event.registrationDeadline.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}.`,
        href: "/events",
        dedupeKey: `event-publish:${event.id}`,
      },
    );
  }

  return event;
}

export async function updateStadiumEvent(
  actor: { id: string; role: Role },
  eventId: string,
  input: {
    title?: string;
    sport?: string;
    description?: string;
    venue?: string;
    startsAt?: Date;
    endsAt?: Date;
    registrationDeadline?: Date;
    capacity?: number | null;
    status?: EventStatus;
    announce?: boolean;
  },
  ipAddress?: string,
) {
  if (!can(actor.role, "events.manage")) {
    throw new ForbiddenError("Only management can update stadium events.");
  }
  const existing = await prisma.stadiumEvent.findUnique({ where: { id: eventId } });
  if (!existing) throw new AppError("Event not found.", 404);

  const nextStartsAt = input.startsAt ?? existing.startsAt;
  const nextEndsAt = input.endsAt ?? existing.endsAt;
  const nextDeadline = input.registrationDeadline ?? existing.registrationDeadline;
  if (nextEndsAt <= nextStartsAt) {
    throw new AppError("Event end time must be after start time.");
  }
  if (nextDeadline > nextStartsAt) {
    throw new AppError("Registration deadline must be on or before start time.");
  }

  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.stadiumEvent.update({
      where: { id: eventId },
      data: {
        ...(input.title !== undefined ? { title: cleanText(input.title, 120) } : {}),
        ...(input.sport !== undefined ? { sport: cleanText(input.sport, 60) } : {}),
        ...(input.description !== undefined ? { description: cleanText(input.description, 1500) } : {}),
        ...(input.venue !== undefined ? { venue: cleanText(input.venue, 120) } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.registrationDeadline !== undefined ? { registrationDeadline: input.registrationDeadline } : {}),
        ...(input.capacity !== undefined ? { capacity: input.capacity } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });
    await audit(
      actor.id,
      "event.update",
      "StadiumEvent",
      eventId,
      { status: saved.status },
      {
        beforeState: { title: existing.title, status: existing.status, capacity: existing.capacity },
        afterState: { title: saved.title, status: saved.status, capacity: saved.capacity },
        ipAddress,
        db: tx,
      },
    );
    return saved;
  });

  if (existing.status !== "PUBLISHED" && updated.status === "PUBLISHED" && input.announce !== false) {
    const members = await prisma.membership.findMany({
      where: { status: { in: ["ACTIVE", "EXPIRING_SOON"] } },
      select: { userId: true },
    });
    await notifyUsers(
      members.map((m) => m.userId),
      {
        type: "EVENT_ANNOUNCEMENT",
        title: `Event Open for Registration: ${updated.title}`,
        body: `${updated.sport} at ${updated.venue}. Registration is now open.`,
        href: "/events",
        dedupeKey: `event-publish:${updated.id}`,
      },
    );
  }

  return updated;
}

export async function registerForEvent(userId: string, eventId: string) {
  await requirePlayableMembership(userId);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM stadium_events WHERE id = ${eventId} FOR UPDATE`;
    const event = await tx.stadiumEvent.findUnique({ where: { id: eventId } });
    if (!event) throw new AppError("Event not found.", 404);
    if (event.status !== "PUBLISHED") {
      throw new AppError("Registration is not open for this event.");
    }
    if (event.registrationDeadline.getTime() < Date.now()) {
      throw new AppError("The registration deadline for this event has passed.");
    }

    const existing = await tx.eventRegistration.findUnique({
      where: { eventId_userId: { eventId, userId } },
    });
    if (existing && !existing.cancelledAt) {
      return existing;
    }

    if (event.capacity !== null) {
      const count = await tx.eventRegistration.count({
        where: { eventId, cancelledAt: null },
      });
      if (count >= event.capacity) {
        throw new AppError("This event has reached participant capacity.");
      }
    }

    return tx.eventRegistration.upsert({
      where: { eventId_userId: { eventId, userId } },
      update: { cancelledAt: null },
      create: { eventId, userId },
    });
  });
}

export async function cancelEventRegistration(userId: string, eventId: string) {
  const existing = await prisma.eventRegistration.findUnique({
    where: { eventId_userId: { eventId, userId } },
  });
  if (!existing || existing.cancelledAt) {
    throw new AppError("Registration not found.", 404);
  }
  return prisma.eventRegistration.update({
    where: { id: existing.id },
    data: { cancelledAt: new Date() },
  });
}
