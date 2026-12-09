import { randomInt } from "node:crypto";
import {
  assertMaxPlayers,
  assertTransition,
  canApproveJoinRequest,
  canStartGame,
  formatBadmintonVacancyText,
  isValidRoomPinFormat,
  normalizeRoomPin,
  openSlots,
  statusAfterRosterChange,
} from "@/domain/game-state";
import { canUseFacilities, resolveMembershipStatus } from "@/domain/membership";
import { slotsOverlap } from "@/domain/overlap";
import { can } from "@/domain/permissions";
import { cleanText } from "@/domain/text";
import { addDays, dateFromIso, isoDate, isSlotInPast, kolkataParts, scheduledStart } from "@/domain/time";
import { prisma } from "@/lib/db";
import type { Tx } from "@/lib/db";
import { formatDay } from "@/lib/format";
import { AppError, ForbiddenError } from "@/server/errors";
import { assertStaffFacilityAccess } from "@/server/facilities";
import { requirePlayableMembership, syncMembership } from "@/server/membership";
import { notifyUsers } from "@/server/notifications";
import { getSettings } from "@/server/settings";
import type { GameType, JoinMode, PlayStyle, Role, SessionPeriod, SkillLevel, Sport } from "../../generated/prisma/client";

const ACTIVE_GAME_STATUSES = ["CREATED", "OPEN", "FULL", "IN_PROGRESS", "WAITING_FOR_REPLACEMENT"] as const;
const PIN_NOT_FOUND_ERROR = "No active badminton game matches that Room PIN.";

async function generateUniqueBadmintonPin(tx: Tx) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const candidate = randomInt(100_000, 1_000_000).toString();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`room_pin_${candidate}`}))`;
    const conflict = await tx.game.findFirst({
      where: {
        roomPin: candidate,
        status: { in: [...ACTIVE_GAME_STATUSES] },
      },
      select: { id: true },
    });
    if (!conflict) {
      return candidate;
    }
  }
  throw new AppError("Could not allocate a unique Room PIN. Please retry.", 500);
}

async function assertNoGameBlock(tx: Tx, userId: string, relatedUserIds: string[]) {
  const uniqueTargets = [...new Set(relatedUserIds)].filter((id) => id && id !== userId);
  if (uniqueTargets.length === 0) return;

  const block = await tx.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userId, blockedId: { in: uniqueTargets } },
        { blockerId: { in: uniqueTargets }, blockedId: userId },
      ],
    },
    select: { id: true },
  });
  if (block) {
    throw new ForbiddenError("You cannot join or request to join this game.");
  }
}

export async function publishBadmintonVacancyNotifications(tx: Tx, gameId: string) {
  const game = await tx.game.findUnique({
    where: { id: gameId },
    include: { participants: true },
  });
  if (!game || game.sport !== "BADMINTON") {
    return { sent: 0, openSlots: 0 };
  }
  if (game.status !== "OPEN" && game.status !== "WAITING_FOR_REPLACEMENT") {
    return { sent: 0, openSlots: 0 };
  }
  if (isSlotInPast({ date: isoDate(game.date), period: game.period, startTime: game.startTime })) {
    return { sent: 0, openSlots: 0 };
  }

  const confirmed = game.participants.filter((p) => p.status === "CONFIRMED");
  const slotsLeft = openSlots(confirmed.length, game.maxPlayers);
  if (slotsLeft <= 0) {
    return { sent: 0, openSlots: 0 };
  }

  const settings = await getSettings(tx);
  const soonDays = Number(settings["membership.expiry_soon_days"]);
  const graceDays = Number(settings["membership.grace_days"]);

  const excludedUserIds = new Set<string>([
    game.organizerId,
    ...game.participants
      .filter((p) => p.status === "CONFIRMED" || p.status === "REQUESTED")
      .map((p) => p.userId),
  ]);

  const rosterUserIds = [...new Set([game.organizerId, ...confirmed.map((p) => p.userId)])];
  if (rosterUserIds.length > 0) {
    const blocks = await tx.userBlock.findMany({
      where: {
        OR: [
          { blockerId: { in: rosterUserIds } },
          { blockedId: { in: rosterUserIds } },
        ],
      },
      select: { blockerId: true, blockedId: true },
    });
    for (const block of blocks) {
      excludedUserIds.add(block.blockerId);
      excludedUserIds.add(block.blockedId);
    }
  }

  const candidates = await tx.user.findMany({
    where: {
      id: { notIn: [...excludedUserIds] },
      blocked: false,
      membership: { is: { status: { in: ["ACTIVE", "EXPIRING_SOON"] } } },
    },
    select: {
      id: true,
      membership: { select: { status: true, expiresAt: true } },
    },
  });

  const now = new Date();
  const eligibleUserIds = candidates
    .filter((candidate) => {
      if (!candidate.membership) return false;
      const resolved = resolveMembershipStatus({
        status: candidate.membership.status,
        expiresAt: candidate.membership.expiresAt,
        now,
        soonDays,
        graceDays,
      });
      return canUseFacilities(resolved);
    })
    .map((candidate) => candidate.id);

  if (eligibleUserIds.length === 0) {
    return { sent: 0, openSlots: slotsLeft };
  }

  const { title, body } = formatBadmintonVacancyText({
    gameType: game.gameType,
    openSlots: slotsLeft,
    dateLabel: formatDay(game.date),
    period: game.period,
    startTime: game.startTime,
  });

  const dedupeKey = `vacancy:${game.id}:s${game.vacancySerial}:o${slotsLeft}`;
  const { created } = await notifyUsers(
    eligibleUserIds,
    {
      type: "GAME_VACANCY",
      title,
      body,
      href: `/portal/games/${game.id}?source=vacancy`,
      dedupeKey,
    },
    tx,
  );

  return { sent: created, openSlots: slotsLeft };
}

export async function syncBadmintonVacancyNotifications(gameId: string) {
  return prisma.$transaction((tx) => publishBadmintonVacancyNotifications(tx, gameId));
}

export function validatePeriodClockTime(period: SessionPeriod, startTime: string | null) {
  if (!startTime) return;
  const match = /^(\d{2}):(\d{2})$/.exec(startTime);
  if (!match) throw new AppError("Use HH:mm format for start time (for example 06:30 or 18:30).");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new AppError("Enter a valid clock time.");
  const total = hour * 60 + minute;
  if (period === "MORNING" && (total < 5 * 60 || total > 11 * 60 + 30)) {
    throw new AppError("Morning games must start between 05:00 and 11:30.");
  }
  if (period === "EVENING" && (total < 15 * 60 || total > 21 * 60 + 30)) {
    throw new AppError("Evening games must start between 15:00 and 21:30.");
  }
}

async function assertNoSlotOverlap(
  tx: Tx,
  userId: string,
  candidate: { date: string; period: SessionPeriod; startTime: string | null; durationMin: number },
  excludeGameId?: string,
) {
  const existing = await tx.gameParticipant.findMany({
    where: {
      userId,
      status: "CONFIRMED",
      game: {
        date: dateFromIso(candidate.date),
        status: { in: [...ACTIVE_GAME_STATUSES] },
        ...(excludeGameId ? { id: { not: excludeGameId } } : {}),
      },
    },
    include: { game: true },
  });

  for (const row of existing) {
    if (
      slotsOverlap(candidate, {
        date: isoDate(row.game.date),
        period: row.game.period,
        startTime: row.game.startTime,
        durationMin: candidate.durationMin,
      })
    ) {
      throw new AppError(
        `You already have a confirmed ${row.game.sport.toLowerCase().replace("_", " ")} game that overlaps this time slot.`,
      );
    }
  }
}

async function assertNoBasketballFloorConflict(
  tx: Tx,
  sport: Sport,
  date: string,
  period: SessionPeriod,
  startTime: string | null,
  durationMin: number,
) {
  if (sport !== "BADMINTON") return;
  const start = scheduledStart(date, startTime, period);
  const end = startTime
    ? new Date(start.getTime() + durationMin * 60_000)
    : scheduledStart(date, period === "MORNING" ? "10:00" : "21:00", period);

  const conflict = await tx.basketballSession.findFirst({
    where: {
      published: true,
      endedAt: null,
      startsAt: { lt: end },
      endsAt: { gt: start },
    },
  });
  if (conflict) {
    throw new AppError(
      "Basketball shared-floor mode is scheduled during this slot, so all four badminton courts are unavailable.",
    );
  }
}

async function offerNextWaitlistPlayer(tx: Tx, gameId: string, offerMinutes: number, now = new Date()) {
  const activeOffer = await tx.gameWaitlist.findFirst({
    where: { gameId, status: "OFFERED" },
  });
  if (activeOffer) return null;

  const next = await tx.gameWaitlist.findFirst({
    where: { gameId, status: "WAITING" },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
  if (!next) return null;

  const expiresAt = new Date(now.getTime() + offerMinutes * 60_000);
  const updated = await tx.gameWaitlist.update({
    where: { id: next.id },
    data: { status: "OFFERED", offeredAt: now, offerExpiresAt: expiresAt },
  });

  await notifyUsers(
    [next.userId],
    {
      type: "WAITLIST_OFFER",
      title: "A game slot opened for you",
      body: `You have ${offerMinutes} minutes to accept your waiting-list spot before it passes to the next player.`,
      href: `/portal/games/${gameId}`,
    },
    tx,
  );
  return updated;
}

export async function createGame(
  userId: string,
  input: {
    sport: Sport;
    gameType: GameType;
    date: string;
    period: SessionPeriod;
    startTime?: string | null;
    skillLevel?: SkillLevel | null;
    playStyle?: PlayStyle | null;
    maxPlayers: number;
    joinMode: JoinMode;
    teamApproval?: boolean;
    description?: string | null;
  },
) {
  const startTime = input.startTime ? input.startTime.trim() : null;
  validatePeriodClockTime(input.period, startTime);
  assertMaxPlayers(input.gameType, input.maxPlayers);
  if (isSlotInPast({ date: input.date, period: input.period, startTime })) {
    throw new AppError("You cannot schedule a game in the past.");
  }

  return prisma.$transaction(async (tx) => {
    await requirePlayableMembership(userId, tx);
    const settings = await getSettings(tx);
    const durationMin = Number(settings["game.duration_minutes"]);
    const graceMinutes = Number(settings["game.grace_minutes"]);

    await assertNoBasketballFloorConflict(tx, input.sport, input.date, input.period, startTime, durationMin);
    await assertNoSlotOverlap(tx, userId, {
      date: input.date,
      period: input.period,
      startTime,
      durationMin,
    });

    const isBadminton = input.sport === "BADMINTON";
    const roomPin = isBadminton ? await generateUniqueBadmintonPin(tx) : null;
    const hasInitialVacancy = isBadminton && 1 < input.maxPlayers;

    const game = await tx.game.create({
      data: {
        sport: input.sport,
        gameType: input.gameType,
        date: dateFromIso(input.date),
        period: input.period,
        startTime,
        skillLevel: input.skillLevel ?? null,
        playStyle: input.playStyle ?? null,
        maxPlayers: input.maxPlayers,
        joinMode: input.joinMode,
        teamApproval: Boolean(input.teamApproval),
        roomPin,
        vacancySerial: hasInitialVacancy ? 1 : 0,
        status: "OPEN",
        description: input.description ? cleanText(input.description, 400) : null,
        organizerId: userId,
        graceMinutes,
        participants: {
          create: {
            userId,
            status: "CONFIRMED",
          },
        },
      },
    });

    if (hasInitialVacancy) {
      await publishBadmintonVacancyNotifications(tx, game.id);
    }

    return game;
  });
}

export async function lookupGameByPin(userId: string, rawPin: string) {
  const pin = normalizeRoomPin(rawPin);
  if (!isValidRoomPinFormat(pin)) {
    throw new AppError(PIN_NOT_FOUND_ERROR, 404);
  }

  const game = await prisma.game.findFirst({
    where: {
      roomPin: pin,
      sport: "BADMINTON",
      status: { in: ["OPEN", "FULL", "IN_PROGRESS", "WAITING_FOR_REPLACEMENT"] },
    },
    include: {
      organizer: { select: { id: true, name: true } },
      participants: { select: { userId: true, status: true } },
    },
  });

  if (!game || isSlotInPast({ date: isoDate(game.date), period: game.period, startTime: game.startTime })) {
    throw new AppError(PIN_NOT_FOUND_ERROR, 404);
  }

  const confirmed = game.participants.filter((p) => p.status === "CONFIRMED");
  const rosterIds = [...new Set([game.organizerId, ...confirmed.map((p) => p.userId)])].filter((id) => id !== userId);
  if (rosterIds.length > 0) {
    const block = await prisma.userBlock.findFirst({
      where: {
        OR: [
          { blockerId: userId, blockedId: { in: rosterIds } },
          { blockerId: { in: rosterIds }, blockedId: userId },
        ],
      },
      select: { id: true },
    });
    if (block) {
      throw new AppError(PIN_NOT_FOUND_ERROR, 404);
    }
  }

  const membership = await syncMembership(userId);
  const playable = canUseFacilities(membership?.status ?? "PENDING");
  const vacancies = openSlots(confirmed.length, game.maxPlayers);
  const myPart = game.participants.find(
    (p) => p.userId === userId && (p.status === "CONFIRMED" || p.status === "REQUESTED"),
  );

  let joinBlockedReason: string | null = null;
  if (!playable) {
    joinBlockedReason = "An active membership is required to submit a join request.";
  } else if (myPart?.status === "CONFIRMED") {
    joinBlockedReason = "You are already confirmed in this game.";
  } else if (myPart?.status === "REQUESTED") {
    joinBlockedReason = "Your join request is already awaiting approval.";
  } else if (game.status === "FULL" || vacancies === 0) {
    joinBlockedReason = "This game is full and not accepting new join requests.";
  } else if (game.status !== "OPEN" && game.status !== "WAITING_FOR_REPLACEMENT") {
    joinBlockedReason = "This game is no longer accepting new join requests.";
  }

  return {
    id: game.id,
    roomPin: game.roomPin,
    sport: game.sport,
    gameType: game.gameType,
    date: game.date.toISOString(),
    period: game.period,
    startTime: game.startTime,
    skillLevel: game.skillLevel,
    playStyle: game.playStyle,
    maxPlayers: game.maxPlayers,
    confirmedCount: confirmed.length,
    vacancies,
    joinMode: game.joinMode,
    teamApproval: game.teamApproval,
    status: game.status,
    description: game.description,
    organizer: game.organizer,
    myParticipantStatus: myPart?.status ?? null,
    canRequestJoin: joinBlockedReason === null,
    joinBlockedReason,
  };
}

export async function joinGame(
  userId: string,
  gameId: string,
  options?: { requestOnly?: boolean; roomPin?: string },
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    await requirePlayableMembership(userId, tx);
    const settings = await getSettings(tx);
    const durationMin = Number(settings["game.duration_minutes"]);

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);

    if (options?.roomPin !== undefined) {
      const normalized = normalizeRoomPin(options.roomPin);
      if (!game.roomPin || normalized !== game.roomPin) {
        throw new AppError(PIN_NOT_FOUND_ERROR, 404);
      }
    }

    if (isSlotInPast({ date: isoDate(game.date), period: game.period, startTime: game.startTime })) {
      throw new AppError("This game slot has expired and is no longer accepting players.");
    }

    if (game.status !== "OPEN" && game.status !== "WAITING_FOR_REPLACEMENT") {
      if (game.status === "FULL") {
        throw new AppError("This game is currently full. Join the waiting list instead.");
      }
      throw new AppError("This game is no longer accepting players.");
    }

    const existing = game.participants.find((p) => p.userId === userId);
    if (existing?.status === "CONFIRMED") {
      throw new AppError("You are already confirmed in this game.");
    }
    if (existing?.status === "REQUESTED") {
      throw new AppError("Your join request is already awaiting approval.");
    }

    const confirmed = game.participants.filter((p) => p.status === "CONFIRMED");
    if (confirmed.length >= game.maxPlayers) {
      throw new AppError("This game is already full and not accepting new requests.");
    }

    await assertNoGameBlock(tx, userId, [game.organizerId, ...confirmed.map((p) => p.userId)]);

    await assertNoSlotOverlap(
      tx,
      userId,
      {
        date: isoDate(game.date),
        period: game.period,
        startTime: game.startTime,
        durationMin,
      },
      game.id,
    );

    const requiresApproval =
      Boolean(options?.requestOnly || options?.roomPin !== undefined) ||
      (game.joinMode === "APPROVAL" && game.status !== "WAITING_FOR_REPLACEMENT");

    if (requiresApproval) {
      const now = new Date();
      const [participant, requester] = await Promise.all([
        tx.gameParticipant.upsert({
          where: { gameId_userId: { gameId, userId } },
          update: {
            status: "REQUESTED",
            requestedAt: now,
            reviewedAt: null,
            reviewedById: null,
          },
          create: {
            gameId,
            userId,
            status: "REQUESTED",
            requestedAt: now,
          },
        }),
        tx.user.findUnique({ where: { id: userId }, select: { name: true } }),
      ]);

      const recipients = game.teamApproval
        ? [game.organizerId, ...confirmed.map((p) => p.userId)]
        : [game.organizerId];

      await notifyUsers(
        recipients,
        {
          type: "GAME_JOIN_REQUEST",
          title: "New join request",
          body: `${requester?.name ?? "A stadium member"} requested to join your ${game.sport.toLowerCase().replace("_", " ")} ${game.gameType.toLowerCase()} game.`,
          href: `/portal/games/${gameId}`,
        },
        tx,
      );
      return { outcome: "REQUESTED" as const, participant, gameStatus: game.status };
    }

    const participant = await tx.gameParticipant.upsert({
      where: { gameId_userId: { gameId, userId } },
      update: { status: "CONFIRMED", reviewedAt: new Date() },
      create: { gameId, userId, status: "CONFIRMED" },
    });

    const newCount = confirmed.length + 1;
    const nextStatus = statusAfterRosterChange({
      count: newCount,
      max: game.maxPlayers,
      current: game.status,
      started: Boolean(game.startedAt),
      replacementOpen: game.status === "WAITING_FOR_REPLACEMENT",
    });

    await tx.game.update({
      where: { id: gameId },
      data: { status: nextStatus },
    });

    await notifyUsers(
      [game.organizerId],
      {
        type: "PLAYER_JOINED",
        title: "Player joined your game",
        body: `Roster is now ${newCount}/${game.maxPlayers} confirmed players.`,
        href: `/portal/games/${gameId}`,
      },
      tx,
    );

    if (nextStatus === "FULL") {
      await notifyUsers(
        [...confirmed.map((p) => p.userId), userId],
        {
          type: "GAME_FULL",
          title: "Game roster is full",
          body: "All slots are filled. Remember that physical badminton courts are first-come-first-served.",
          href: `/portal/games/${gameId}`,
        },
        tx,
      );
    }

    return { outcome: "CONFIRMED" as const, participant, gameStatus: nextStatus };
  });
}

export async function reviewJoinRequest(
  actorId: string,
  actorRole: Role,
  gameId: string,
  participantId: string,
  decision: "APPROVE" | "DECLINE",
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const settings = await getSettings(tx);
    const durationMin = Number(settings["game.duration_minutes"]);

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);

    const target = game.participants.find((p) => p.id === participantId);
    const confirmed = game.participants.filter((p) => p.status === "CONFIRMED");
    const confirmedIds = confirmed.map((p) => p.userId);
    const isModerator = can(actorRole, "games.moderate");

    if (!target) {
      throw new AppError("Join request is no longer pending.", 404);
    }

    const allowed = canApproveJoinRequest({
      actorId,
      actorIsModerator: isModerator,
      organizerId: game.organizerId,
      teamApproval: game.teamApproval,
      confirmedParticipantIds: confirmedIds,
      targetUserId: target.userId,
    });
    if (!allowed) {
      throw new ForbiddenError(
        game.teamApproval
          ? "Only the game organizer, confirmed participants, or an administrator can review join requests."
          : "Only the game organizer or an administrator can review requests.",
      );
    }

    if (target.status !== "REQUESTED") {
      throw new AppError("Join request is no longer pending.", 404);
    }

    if (game.status === "CANCELLED" || game.status === "COMPLETED" || game.status === "INCOMPLETE") {
      throw new AppError("This game has ended or been cancelled.");
    }

    const now = new Date();
    if (decision === "DECLINE") {
      await tx.gameParticipant.update({
        where: { id: target.id },
        data: { status: "DECLINED", reviewedAt: now, reviewedById: actorId },
      });
      await notifyUsers(
        [target.userId],
        {
          type: "JOIN_REQUEST_DECLINED",
          title: "Join request declined",
          body: "Your request to join this game was declined.",
          href: `/portal/games/${gameId}`,
        },
        tx,
      );
      return { status: game.status, participantStatus: "DECLINED" as const };
    }

    if (isSlotInPast({ date: isoDate(game.date), period: game.period, startTime: game.startTime })) {
      throw new AppError("This game slot has expired and is no longer accepting players.");
    }
    if (game.status !== "OPEN" && game.status !== "WAITING_FOR_REPLACEMENT") {
      throw new AppError("This game is already full or no longer accepting players.");
    }

    assertMaxPlayers(game.gameType, game.maxPlayers);
    const formatCap = game.gameType === "SINGLES" ? 2 : 4;
    if (confirmed.length >= game.maxPlayers || confirmed.length >= formatCap) {
      throw new AppError("This game is already at maximum player capacity.");
    }

    await requirePlayableMembership(target.userId, tx);
    await assertNoGameBlock(tx, target.userId, [game.organizerId, ...confirmedIds]);
    await assertNoSlotOverlap(
      tx,
      target.userId,
      {
        date: isoDate(game.date),
        period: game.period,
        startTime: game.startTime,
        durationMin,
      },
      game.id,
    );

    await tx.gameParticipant.update({
      where: { id: target.id },
      data: { status: "CONFIRMED", reviewedAt: now, reviewedById: actorId },
    });

    const newCount = confirmed.length + 1;
    const nextStatus = statusAfterRosterChange({
      count: newCount,
      max: game.maxPlayers,
      current: game.status,
      started: Boolean(game.startedAt),
    });

    await tx.game.update({
      where: { id: gameId },
      data: { status: nextStatus },
    });

    await notifyUsers(
      [target.userId],
      {
        type: "JOIN_REQUEST_APPROVED",
        title: "Join request approved",
        body: `You are confirmed in the game roster (${newCount}/${game.maxPlayers} players).`,
        href: `/portal/games/${gameId}`,
      },
      tx,
    );

    if (actorId !== game.organizerId) {
      await notifyUsers(
        [game.organizerId],
        {
          type: "PLAYER_JOINED",
          title: "Player approved for game",
          body: `Roster is now ${newCount}/${game.maxPlayers} confirmed players.`,
          href: `/portal/games/${gameId}`,
        },
        tx,
      );
    }

    if (nextStatus === "FULL") {
      await notifyUsers(
        [...confirmedIds, target.userId],
        {
          type: "GAME_FULL",
          title: "Game roster is full",
          body: "All slots are filled. Remember that physical badminton courts are first-come-first-served.",
          href: `/portal/games/${gameId}`,
        },
        tx,
      );
    }

    return { status: nextStatus, participantStatus: "CONFIRMED" as const, confirmedCount: newCount };
  });
}

export async function leaveGame(userId: string, gameId: string, needsReplacement = false) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const settings = await getSettings(tx);
    const offerMinutes = Number(settings["game.offer_minutes"]);

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    if (game.status === "COMPLETED" || game.status === "CANCELLED" || game.status === "INCOMPLETE") {
      throw new AppError("This game has already ended.");
    }
    if (game.organizerId === userId) {
      throw new AppError("As the organizer, cancel the game instead of leaving silently.");
    }

    const participant = game.participants.find((p) => p.userId === userId);
    if (!participant || (participant.status !== "CONFIRMED" && participant.status !== "REQUESTED")) {
      throw new AppError("You are not currently active in this game.");
    }

    const wasConfirmed = participant.status === "CONFIRMED";
    await tx.gameParticipant.update({
      where: { id: participant.id },
      data: { status: needsReplacement && wasConfirmed ? "REPLACED" : "CANCELLED" },
    });

    if (!wasConfirmed) {
      return { gameStatus: game.status, offeredWaitlistUserId: null };
    }

    const remainingConfirmed = game.participants.filter(
      (p) => p.userId !== userId && p.status === "CONFIRMED",
    ).length;

    const nextStatus = statusAfterRosterChange({
      count: remainingConfirmed,
      max: game.maxPlayers,
      current: game.status,
      started: Boolean(game.startedAt),
      replacementOpen: needsReplacement || game.status === "WAITING_FOR_REPLACEMENT",
    });

    const opensVacancy =
      game.sport === "BADMINTON" &&
      remainingConfirmed < game.maxPlayers &&
      (nextStatus === "OPEN" || nextStatus === "WAITING_FOR_REPLACEMENT");

    await tx.game.update({
      where: { id: gameId },
      data: {
        status: nextStatus,
        ...(opensVacancy ? { vacancySerial: { increment: 1 } } : {}),
      },
    });

    await notifyUsers(
      [game.organizerId],
      {
        type: needsReplacement ? "REPLACEMENT_NEEDED" : "PLAYER_CANCELLED",
        title: needsReplacement ? "Replacement needed for game" : "Player withdrew from game",
        body: `Roster is now ${remainingConfirmed}/${game.maxPlayers}.`,
        href: `/portal/games/${gameId}`,
      },
      tx,
    );

    const offered = await offerNextWaitlistPlayer(tx, gameId, offerMinutes);
    if (opensVacancy) {
      await publishBadmintonVacancyNotifications(tx, gameId);
    }
    return { gameStatus: nextStatus, offeredWaitlistUserId: offered?.userId ?? null };
  });
}

export async function removeParticipant(
  actorId: string,
  actorRole: Role,
  gameId: string,
  participantId: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const settings = await getSettings(tx);
    const offerMinutes = Number(settings["game.offer_minutes"]);

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    if (game.organizerId !== actorId && !can(actorRole, "games.moderate")) {
      throw new ForbiddenError("Only the game organizer or an administrator can remove participants.");
    }
    if (game.status === "COMPLETED" || game.status === "CANCELLED" || game.status === "INCOMPLETE") {
      throw new AppError("This game has already ended.");
    }

    const target = game.participants.find((p) => p.id === participantId);
    if (!target || target.status !== "CONFIRMED") {
      throw new AppError("Confirmed participant not found in this game.", 404);
    }
    if (target.userId === game.organizerId) {
      throw new AppError("The organizer cannot be removed. Cancel the game instead.");
    }

    const now = new Date();
    const removedStatus =
      game.status === "IN_PROGRESS" || game.status === "WAITING_FOR_REPLACEMENT" ? "REPLACED" : "CANCELLED";

    await tx.gameParticipant.update({
      where: { id: target.id },
      data: {
        status: removedStatus,
        reviewedAt: now,
        reviewedById: actorId,
      },
    });

    const remainingConfirmed = game.participants.filter(
      (p) => p.id !== target.id && p.status === "CONFIRMED",
    ).length;

    const nextStatus = statusAfterRosterChange({
      count: remainingConfirmed,
      max: game.maxPlayers,
      current: game.status,
      started: Boolean(game.startedAt),
      replacementOpen: game.status === "IN_PROGRESS" || game.status === "WAITING_FOR_REPLACEMENT",
    });

    const opensVacancy =
      game.sport === "BADMINTON" &&
      remainingConfirmed < game.maxPlayers &&
      (nextStatus === "OPEN" || nextStatus === "WAITING_FOR_REPLACEMENT");

    await tx.game.update({
      where: { id: gameId },
      data: {
        status: nextStatus,
        ...(opensVacancy ? { vacancySerial: { increment: 1 } } : {}),
      },
    });

    await notifyUsers(
      [target.userId],
      {
        type: "PLAYER_CANCELLED",
        title: "Removed from game roster",
        body: "The game organizer updated the roster and removed your spot.",
        href: `/portal/games/${gameId}`,
      },
      tx,
    );

    const offered = await offerNextWaitlistPlayer(tx, gameId, offerMinutes, now);
    if (opensVacancy) {
      await publishBadmintonVacancyNotifications(tx, gameId);
    }

    return {
      gameStatus: nextStatus,
      confirmedCount: remainingConfirmed,
      offeredWaitlistUserId: offered?.userId ?? null,
    };
  });
}

export async function updateTeamApproval(
  actorId: string,
  actorRole: Role,
  gameId: string,
  teamApproval: boolean,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const game = await tx.game.findUnique({ where: { id: gameId } });
    if (!game) throw new AppError("Game not found.", 404);
    if (game.organizerId !== actorId && !can(actorRole, "games.moderate")) {
      throw new ForbiddenError("Only the game organizer or an administrator can change approval settings.");
    }
    if (game.status === "COMPLETED" || game.status === "CANCELLED" || game.status === "INCOMPLETE") {
      throw new AppError("This game has already ended.");
    }
    return tx.game.update({
      where: { id: gameId },
      data: { teamApproval },
    });
  });
}

export async function cancelGame(actorId: string, actorRole: Role, gameId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    if (game.organizerId !== actorId && !can(actorRole, "games.moderate")) {
      throw new ForbiddenError("Only the organizer or an administrator can cancel this game.");
    }
    assertTransition(game.status, "CANCELLED");

    await tx.game.update({
      where: { id: gameId },
      data: { status: "CANCELLED" },
    });
    await tx.gameWaitlist.updateMany({
      where: { gameId, status: { in: ["WAITING", "OFFERED"] } },
      data: { status: "EXPIRED" },
    });

    const targets = game.participants
      .filter((p) => p.userId !== actorId && (p.status === "CONFIRMED" || p.status === "REQUESTED"))
      .map((p) => p.userId);
    await notifyUsers(
      targets,
      {
        type: "GAME_CANCELLED",
        title: "Game cancelled",
        body: "A scheduled game you were part of has been cancelled.",
        href: `/portal/games/${gameId}`,
      },
      tx,
    );
    return { status: "CANCELLED" as const };
  });
}

export async function joinWaitlist(userId: string, gameId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    await requirePlayableMembership(userId, tx);

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    if (game.status !== "FULL" && game.status !== "WAITING_FOR_REPLACEMENT") {
      throw new AppError("Waitlist is only available for full games or games waiting for a replacement.");
    }
    const existingParticipant = game.participants.find((p) => p.userId === userId);
    if (existingParticipant?.status === "CONFIRMED") {
      throw new AppError("You are already confirmed in this game.");
    }

    const existingEntry = await tx.gameWaitlist.findUnique({
      where: { gameId_userId: { gameId, userId } },
    });
    if (existingEntry && (existingEntry.status === "WAITING" || existingEntry.status === "OFFERED")) {
      return existingEntry;
    }

    const last = await tx.gameWaitlist.findFirst({
      where: { gameId },
      orderBy: { position: "desc" },
    });
    const position = (last?.position ?? 0) + 1;

    return tx.gameWaitlist.upsert({
      where: { gameId_userId: { gameId, userId } },
      update: { position, status: "WAITING", offeredAt: null, offerExpiresAt: null },
      create: { gameId, userId, position, status: "WAITING" },
    });
  });
}

export async function respondToWaitlistOffer(
  userId: string,
  gameId: string,
  decision: "ACCEPT" | "DECLINE",
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const settings = await getSettings(tx);
    const offerMinutes = Number(settings["game.offer_minutes"]);
    const durationMin = Number(settings["game.duration_minutes"]);
    const now = new Date();

    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);

    const entry = await tx.gameWaitlist.findUnique({
      where: { gameId_userId: { gameId, userId } },
    });
    if (!entry || entry.status !== "OFFERED") {
      throw new AppError("You do not have an active waitlist offer for this game.");
    }

    if (entry.offerExpiresAt && entry.offerExpiresAt.getTime() < now.getTime()) {
      await tx.gameWaitlist.update({ where: { id: entry.id }, data: { status: "EXPIRED" } });
      await offerNextWaitlistPlayer(tx, gameId, offerMinutes, now);
      throw new AppError("This waitlist offer has expired and moved to the next player.");
    }

    if (decision === "DECLINE") {
      await tx.gameWaitlist.update({ where: { id: entry.id }, data: { status: "DECLINED" } });
      await offerNextWaitlistPlayer(tx, gameId, offerMinutes, now);
      return { accepted: false, gameStatus: game.status };
    }

    await requirePlayableMembership(userId, tx);
    const confirmedCount = game.participants.filter((p) => p.status === "CONFIRMED").length;
    if (confirmedCount >= game.maxPlayers) {
      throw new AppError("No open slot remains in this game.");
    }
    await assertNoSlotOverlap(
      tx,
      userId,
      {
        date: isoDate(game.date),
        period: game.period,
        startTime: game.startTime,
        durationMin,
      },
      game.id,
    );

    await tx.gameParticipant.upsert({
      where: { gameId_userId: { gameId, userId } },
      update: { status: "CONFIRMED" },
      create: { gameId, userId, status: "CONFIRMED" },
    });
    await tx.gameWaitlist.update({
      where: { id: entry.id },
      data: { status: "PROMOTED" },
    });

    const nextStatus = statusAfterRosterChange({
      count: confirmedCount + 1,
      max: game.maxPlayers,
      current: game.status,
      started: Boolean(game.startedAt),
      replacementOpen: game.status === "WAITING_FOR_REPLACEMENT",
    });

    const stillOpen =
      game.sport === "BADMINTON" &&
      confirmedCount + 1 < game.maxPlayers &&
      (nextStatus === "OPEN" || nextStatus === "WAITING_FOR_REPLACEMENT");

    await tx.game.update({
      where: { id: gameId },
      data: {
        status: nextStatus,
        ...(stillOpen ? { vacancySerial: { increment: 1 } } : {}),
      },
    });

    await notifyUsers(
      [game.organizerId],
      {
        type: "PLAYER_JOINED",
        title: "Waitlist player joined",
        body: `A player from the waiting list accepted the open slot (${confirmedCount + 1}/${game.maxPlayers}).`,
        href: `/portal/games/${gameId}`,
      },
      tx,
    );

    if (stillOpen) {
      await publishBadmintonVacancyNotifications(tx, gameId);
    }

    return { accepted: true, gameStatus: nextStatus };
  });
}

export async function updateGameLifecycle(
  actorId: string,
  actorRole: Role,
  gameId: string,
  action: "START" | "COMPLETE" | "INCOMPLETE" | "OPEN_REPLACEMENT",
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    const isStaffOrAdmin = can(actorRole, "attendance.view") || can(actorRole, "games.moderate");
    if (game.organizerId !== actorId && !isStaffOrAdmin) {
      throw new ForbiddenError("Only the organizer or stadium staff can update this game state.");
    }
    if (game.organizerId !== actorId && actorRole === "STAFF") {
      const sportFacility = await tx.facility.findUnique({ where: { kind: game.sport }, select: { id: true } });
      if (sportFacility) {
        await assertStaffFacilityAccess(tx, actorId, actorRole, sportFacility.id);
      }
    }

    const confirmedCount = game.participants.filter((p) => p.status === "CONFIRMED").length;
    const now = new Date();

    if (action === "START") {
      if (!canStartGame(game.gameType, confirmedCount)) {
        throw new AppError("At least 2 confirmed players are required to start.");
      }
      assertTransition(game.status, "IN_PROGRESS");
      return tx.game.update({
        where: { id: gameId },
        data: { status: "IN_PROGRESS", startedAt: game.startedAt ?? now },
      });
    }

    if (action === "COMPLETE") {
      assertTransition(game.status, "COMPLETED");
      return tx.game.update({
        where: { id: gameId },
        data: { status: "COMPLETED", completedAt: now },
      });
    }

    if (action === "INCOMPLETE") {
      assertTransition(game.status, "INCOMPLETE");
      return tx.game.update({
        where: { id: gameId },
        data: { status: "INCOMPLETE", completedAt: now },
      });
    }

    assertTransition(game.status, "WAITING_FOR_REPLACEMENT");
    const opensVacancy = game.sport === "BADMINTON" && confirmedCount < game.maxPlayers;
    const updated = await tx.game.update({
      where: { id: gameId },
      data: {
        status: "WAITING_FOR_REPLACEMENT",
        ...(opensVacancy ? { vacancySerial: { increment: 1 } } : {}),
      },
    });
    const settings = await getSettings(tx);
    await offerNextWaitlistPlayer(tx, gameId, Number(settings["game.offer_minutes"]), now);
    if (opensVacancy) {
      await publishBadmintonVacancyNotifications(tx, gameId);
    }
    return updated;
  });
}

export async function recordGameAttendance(
  actorId: string,
  actorRole: Role,
  gameId: string,
  marks: Array<{ userId: string; status: "PRESENT" | "ABSENT" }>,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM games WHERE id = ${gameId} FOR UPDATE`;
    const game = await tx.game.findUnique({
      where: { id: gameId },
      include: { participants: true },
    });
    if (!game) throw new AppError("Game not found.", 404);
    const isStaffOrAdmin = can(actorRole, "attendance.view") || can(actorRole, "games.moderate");
    if (game.organizerId !== actorId && !isStaffOrAdmin) {
      throw new ForbiddenError("Only the organizer or stadium staff can record attendance.");
    }
    if (game.organizerId !== actorId && actorRole === "STAFF") {
      const sportFacility = await tx.facility.findUnique({ where: { kind: game.sport }, select: { id: true } });
      if (sportFacility) {
        await assertStaffFacilityAccess(tx, actorId, actorRole, sportFacility.id);
      }
    }

    const settings = await getSettings(tx);
    const threshold = Number(settings["game.noshow_flag_threshold"]);
    const validParticipants = new Set(
      game.participants
        .filter((p) => p.status === "CONFIRMED" || p.status === "NO_SHOW")
        .map((p) => p.userId),
    );

    for (const mark of marks) {
      if (!validParticipants.has(mark.userId)) continue;
      await tx.gameAttendance.upsert({
        where: { gameId_userId: { gameId, userId: mark.userId } },
        update: { status: mark.status, markedById: actorId, markedAt: new Date() },
        create: { gameId, userId: mark.userId, status: mark.status, markedById: actorId },
      });
      await tx.gameParticipant.update({
        where: { gameId_userId: { gameId, userId: mark.userId } },
        data: { status: mark.status === "ABSENT" ? "NO_SHOW" : "CONFIRMED" },
      });
      const noShowCount = await tx.gameAttendance.count({
        where: { userId: mark.userId, status: "ABSENT" },
      });
      await tx.playerProfile.updateMany({
        where: { userId: mark.userId },
        data: {
          noShowCount,
          flaggedForReview: noShowCount >= threshold,
        },
      });
    }
  });
}

export async function processGameRemindersAndExpiries(now = new Date()) {
  const settings = await getSettings();
  const offerMinutes = Number(settings["game.offer_minutes"]);

  // 1. Expire stale waitlist offers and cascade to next waiting member
  const expiredOffers = await prisma.gameWaitlist.findMany({
    where: { status: "OFFERED", offerExpiresAt: { lt: now } },
    select: { id: true, gameId: true },
  });

  let cascaded = 0;
  for (const offer of expiredOffers) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM games WHERE id = ${offer.gameId} FOR UPDATE`;
      const current = await tx.gameWaitlist.findUnique({ where: { id: offer.id } });
      if (!current || current.status !== "OFFERED") return;
      await tx.gameWaitlist.update({ where: { id: current.id }, data: { status: "EXPIRED" } });
      const next = await offerNextWaitlistPlayer(tx, offer.gameId, offerMinutes, now);
      if (next) {
        cascaded += 1;
      } else {
        const game = await tx.game.findUnique({ where: { id: offer.gameId } });
        if (
          game &&
          game.sport === "BADMINTON" &&
          (game.status === "OPEN" || game.status === "WAITING_FOR_REPLACEMENT")
        ) {
          await tx.game.update({
            where: { id: offer.gameId },
            data: { vacancySerial: { increment: 1 } },
          });
          await publishBadmintonVacancyNotifications(tx, offer.gameId);
        }
      }
    });
  }

  // 2. Send reminders for games starting in the next 2 hours
  const todayIso = kolkataParts(now).date;
  const tomorrowIso = addDays(todayIso, 1);
  const upcomingGames = await prisma.game.findMany({
    where: {
      status: { in: ["OPEN", "FULL"] },
      date: { in: [dateFromIso(todayIso), dateFromIso(tomorrowIso)] },
    },
    include: {
      participants: { where: { status: "CONFIRMED" } },
    },
  });

  let remindersSent = 0;
  const twoHoursMs = 2 * 60 * 60 * 1000;
  const recentCutoff = new Date(now.getTime() - 12 * 60 * 60 * 1000);

  for (const game of upcomingGames) {
    const startAt = scheduledStart(isoDate(game.date), game.startTime, game.period);
    const diff = startAt.getTime() - now.getTime();
    if (diff <= 0 || diff > twoHoursMs) continue;
    const href = `/portal/games/${game.id}`;
    const alreadyReminded = await prisma.notification.findFirst({
      where: { type: "GAME_REMINDER", href, createdAt: { gte: recentCutoff } },
    });
    if (alreadyReminded) continue;

    await notifyUsers(
      game.participants.map((p) => p.userId),
      {
        type: "GAME_REMINDER",
        title: "Upcoming game reminder",
        body: `Your ${game.sport.toLowerCase().replace("_", " ")} ${game.gameType.toLowerCase()} game starts soon. Courts remain first-come-first-served.`,
        href,
      },
    );
    remindersSent += game.participants.length;
  }

  // 3. Sync memberships expiring soon / expired
  const memberships = await prisma.membership.findMany({
    where: { status: { in: ["ACTIVE", "EXPIRING_SOON"] } },
    select: { userId: true, status: true },
  });
  let membershipChanges = 0;
  for (const row of memberships) {
    const updated = await syncMembership(row.userId);
    if (updated && updated.status !== row.status) {
      membershipChanges += 1;
      await notifyUsers([row.userId], {
        type: "MEMBERSHIP_EXPIRY",
        title: updated.status === "EXPIRED" ? "Membership expired" : "Membership expiring soon",
        body:
          updated.status === "EXPIRED"
            ? "Your stadium membership has expired. Renew (₹1,000/month) to resume joining games and facilities."
            : "Your stadium membership is expiring soon. Renew online or at the stadium desk to avoid interruption.",
        href: "/portal/membership",
      });
    }
  }

  return {
    expiredOffers: expiredOffers.length,
    cascadedOffers: cascaded,
    remindersSent,
    membershipChanges,
  };
}
