import "dotenv/config";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { signWebhookBody } from "@/domain/payments";
import { addDays, kolkataParts } from "@/domain/time";

const mockCookieValues = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mockCookieValues.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
    set: (name: string, value: string, options?: { maxAge?: number }) => {
      if (options?.maxAge === 0 || value === "") {
        mockCookieValues.delete(name);
      } else {
        mockCookieValues.set(name, value);
      }
    },
  }),
}));

let prisma: (typeof import("@/lib/db"))["prisma"];
let authSvc: typeof import("@/server/auth");
let settingsSvc: typeof import("@/server/settings");
let membershipSvc: typeof import("@/server/membership");
let paymentSvc: typeof import("@/server/payments");
let gameSvc: typeof import("@/server/games");
let facilitySvc: typeof import("@/server/facilities");

async function resetTestDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      event_registrations,
      stadium_events,
      admin_audit_logs,
      notifications,
      notification_preferences,
      member_reports,
      user_blocks,
      messages,
      basketball_sessions,
      basketball_interest,
      yoga_registrations,
      yoga_sessions,
      game_attendance,
      game_waitlists,
      game_participants,
      games,
      player_availability,
      staff_assignments,
      facility_reports,
      facility_checkins,
      court_queue,
      court_status_history,
      courts,
      facility_schedules,
      facilities,
      payment_webhook_events,
      payments,
      memberships,
      membership_plans,
      player_profiles,
      sessions,
      profiles,
      application_settings
    RESTART IDENTITY CASCADE
  `);

  await settingsSvc.ensureSettings();

  await prisma.membershipPlan.createMany({
    data: [
      {
        code: "INITIAL",
        name: "Initial Stadium Membership",
        amountPaise: 500000,
        intervalDays: 30,
        active: true,
      },
      {
        code: "MONTHLY_RENEWAL",
        name: "Monthly Membership Renewal",
        amountPaise: 100000,
        intervalDays: 30,
        active: true,
      },
    ],
  });

  const badminton = await prisma.facility.create({
    data: {
      kind: "BADMINTON",
      name: "Badminton Hall",
      summary: "4 courts",
      description: "4 indoor badminton courts.",
    },
  });
  await prisma.court.createMany({
    data: [
      { facilityId: badminton.id, code: "B1", name: "Court 1" },
      { facilityId: badminton.id, code: "B2", name: "Court 2" },
      { facilityId: badminton.id, code: "B3", name: "Court 3" },
      { facilityId: badminton.id, code: "B4", name: "Court 4" },
    ],
  });

  const tt = await prisma.facility.create({
    data: {
      kind: "TABLE_TENNIS",
      name: "Table Tennis Zone",
      summary: "2 tables",
      description: "2 table tennis tables.",
    },
  });
  await prisma.court.createMany({
    data: [
      { facilityId: tt.id, code: "TT1", name: "Table 1" },
      { facilityId: tt.id, code: "TT2", name: "Table 2" },
    ],
  });

  await prisma.facility.createMany({
    data: [
      { kind: "GYM", name: "Conditioning Gym", summary: "Gym", description: "Gym facility." },
      { kind: "YOGA", name: "Morning Yoga", summary: "Morning Yoga", description: "Morning-only yoga." },
      {
        kind: "BASKETBALL",
        name: "Basketball Mode",
        summary: "Shared Floor",
        description: "Shared basketball floor.",
      },
    ],
  });
}

async function createActiveMember(name: string, email: string) {
  const user = await authSvc.registerAccount({
    name,
    email,
    password: "MemberPass#2026",
  });
  const membership = await prisma.membership.findUniqueOrThrow({ where: { userId: user.id } });
  await prisma.$transaction((tx) =>
    membershipSvc.activateMembership({
      tx,
      membershipId: membership.id,
      periodDays: 30,
    }),
  );
  return user;
}

describe("Anil Kumble Stadium — PostgreSQL integration suite", () => {
  beforeAll(async () => {
    const testUrl = process.env.TEST_DATABASE_URL?.trim();
    if (!testUrl || !testUrl.includes("_test")) {
      throw new Error("TEST_DATABASE_URL must be configured and point to a *_test PostgreSQL database.");
    }
    process.env.DATABASE_URL = testUrl;

    const dbMod = await import("@/lib/db");
    prisma = dbMod.prisma;
    authSvc = await import("@/server/auth");
    settingsSvc = await import("@/server/settings");
    membershipSvc = await import("@/server/membership");
    paymentSvc = await import("@/server/payments");
    gameSvc = await import("@/server/games");
    facilitySvc = await import("@/server/facilities");

    await resetTestDatabase();
  });

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
  });

  it("authenticates users, validates sessions, and invalidates tokens on password change", async () => {
    const user = await authSvc.registerAccount({
      name: "Rohan Mehta",
      email: "rohan.auth@example.com",
      password: "Password#123",
    });
    expect(user.role).toBe("MEMBER");

    const authed = await authSvc.authenticate("rohan.auth@example.com", "Password#123");
    expect(authed.id).toBe(user.id);

    await expect(authSvc.authenticate("rohan.auth@example.com", "WrongPass")).rejects.toThrow();

    const session = await authSvc.startSession(user.id);
    const loaded = await authSvc.userForToken(session.token);
    expect(loaded?.id).toBe(user.id);

    await authSvc.changePassword(user.id, "Password#123", "UpdatedPass#456");
    expect(await authSvc.userForToken(session.token)).toBeNull();
    const relogin = await authSvc.authenticate("rohan.auth@example.com", "UpdatedPass#456");
    expect(relogin.id).toBe(user.id);
  });

  it("enforces membership pricing (₹5,000 initial, ₹1,000 renewal), signature checks, webhook idempotency, offline approval, and expiry", async () => {
    const pendingUser = await authSvc.registerAccount({
      name: "Meera Nair",
      email: "meera.pay@example.com",
      password: "Password#123",
    });

    const slotDate = addDays(kolkataParts().date, 2);
    await expect(
      gameSvc.createGame(pendingUser.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: slotDate,
        period: "MORNING",
        startTime: "07:00",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/active membership/i);

    const initialOrder = await paymentSvc.createOnlinePaymentOrder(pendingUser.id);
    if (initialOrder.mode !== "sandbox") throw new Error("Expected sandbox mode");
    expect(initialOrder.purpose).toBe("INITIAL");
    expect(initialOrder.amountPaise).toBe(500000);

    await expect(
      paymentSvc.verifyOnlinePayment(pendingUser.id, {
        orderId: initialOrder.orderId,
        paymentId: initialOrder.suggestedPaymentId,
        signature: "0".repeat(64),
      }),
    ).rejects.toThrow(/signature verification failed/i);

    const paid = await paymentSvc.verifyOnlinePayment(pendingUser.id, {
      orderId: initialOrder.orderId,
      paymentId: initialOrder.suggestedPaymentId,
      signature: initialOrder.signature,
    });
    expect(paid.payment.status).toBe("PAID");
    expect(paid.payment.receiptNumber).toMatch(/^AKS-/);
    expect(paid.membership?.status).toBe("ACTIVE");

    const renewalOrder = await paymentSvc.createOnlinePaymentOrder(pendingUser.id);
    if (renewalOrder.mode !== "sandbox") throw new Error("Expected sandbox mode");
    expect(renewalOrder.purpose).toBe("RENEWAL");
    expect(renewalOrder.amountPaise).toBe(100000);

    const webhookBody = JSON.stringify({
      event: "payment.captured",
      orderId: renewalOrder.orderId,
      paymentId: renewalOrder.suggestedPaymentId,
    });
    const secret = process.env.SANDBOX_PAYMENT_SECRET!;

    await expect(
      paymentSvc.processPaymentWebhook({
        rawBody: webhookBody,
        signature: "bad_sig",
        provider: "sandbox",
        eventIdHeader: "evt_001",
      }),
    ).rejects.toThrow(/invalid webhook signature/i);

    const firstHook = await paymentSvc.processPaymentWebhook({
      rawBody: webhookBody,
      signature: signWebhookBody(webhookBody, secret),
      provider: "sandbox",
      eventIdHeader: "evt_001",
    });
    expect(firstHook.idempotent).toBe(false);

    const afterFirst = await prisma.membership.findUniqueOrThrow({ where: { userId: pendingUser.id } });
    const replayHook = await paymentSvc.processPaymentWebhook({
      rawBody: webhookBody,
      signature: signWebhookBody(webhookBody, secret),
      provider: "sandbox",
      eventIdHeader: "evt_001",
    });
    expect(replayHook.idempotent).toBe(true);
    const afterReplay = await prisma.membership.findUniqueOrThrow({ where: { userId: pendingUser.id } });
    expect(afterReplay.expiresAt?.getTime()).toBe(afterFirst.expiresAt?.getTime());

    const admin = await authSvc.registerAccount({
      name: "Admin Desk",
      email: "admin.verify@example.com",
      password: "Password#123",
    });
    await prisma.user.update({ where: { id: admin.id }, data: { role: "ADMINISTRATOR" } });

    const offline = await paymentSvc.submitOfflinePayment(pendingUser.id, "UPI-DESK-991122");
    expect(offline.status).toBe("PENDING_VERIFICATION");
    const approved = await paymentSvc.verifyOfflinePayment(
      admin.id,
      "ADMINISTRATOR",
      offline.id,
      "APPROVE",
    );
    expect(approved.payment.status).toBe("PAID");

    await prisma.membership.update({
      where: { userId: pendingUser.id },
      data: { expiresAt: new Date(Date.now() - 86_400_000), status: "ACTIVE" },
    });
    const expired = await membershipSvc.syncMembership(pendingUser.id);
    expect(expired?.status).toBe("EXPIRED");
    await expect(
      gameSvc.createGame(pendingUser.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: slotDate,
        period: "MORNING",
        startTime: "08:00",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/active membership/i);
  });

  it("prevents slot double-booking on concurrent joins, supports approval games, waitlist cascade, replacement, and no-show flags", async () => {
    const a = await createActiveMember("Player A", "a.match@example.com");
    const b = await createActiveMember("Player B", "b.match@example.com");
    const c = await createActiveMember("Player C", "c.match@example.com");
    const d = await createActiveMember("Player D", "d.match@example.com");
    const staff = await authSvc.registerAccount({
      name: "Court Staff",
      email: "staff.match@example.com",
      password: "Password#123",
    });
    await prisma.user.update({ where: { id: staff.id }, data: { role: "STAFF" } });

    const futureDate = addDays(kolkataParts().date, 3);
    const singlesGame = await gameSvc.createGame(a.id, {
      sport: "BADMINTON",
      gameType: "SINGLES",
      date: futureDate,
      period: "EVENING",
      startTime: "18:00",
      maxPlayers: 2,
      joinMode: "OPEN",
    });

    await expect(
      gameSvc.createGame(a.id, {
        sport: "TABLE_TENNIS",
        gameType: "SINGLES",
        date: futureDate,
        period: "EVENING",
        startTime: "18:30",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/overlaps/i);

    const [r1, r2] = await Promise.allSettled([
      gameSvc.joinGame(b.id, singlesGame.id),
      gameSvc.joinGame(c.id, singlesGame.id),
    ]);
    const wins = [r1, r2].filter((r) => r.status === "fulfilled");
    const losses = [r1, r2].filter((r) => r.status === "rejected");
    expect(wins.length).toBe(1);
    expect(losses.length).toBe(1);

    const winnerId = wins[0].status === "fulfilled" ? wins[0].value.participant.userId : b.id;
    const loserId = winnerId === b.id ? c.id : b.id;

    const wait1 = await gameSvc.joinWaitlist(loserId, singlesGame.id);
    const wait2 = await gameSvc.joinWaitlist(d.id, singlesGame.id);
    expect(wait1.position).toBe(1);
    expect(wait2.position).toBe(2);

    const left = await gameSvc.leaveGame(winnerId, singlesGame.id, true);
    expect(left.gameStatus).toBe("WAITING_FOR_REPLACEMENT");
    expect(left.offeredWaitlistUserId).toBe(loserId);

    await prisma.gameWaitlist.update({
      where: { gameId_userId: { gameId: singlesGame.id, userId: loserId } },
      data: { offerExpiresAt: new Date(Date.now() - 60_000) },
    });
    const cronResult = await gameSvc.processGameRemindersAndExpiries();
    expect(cronResult.expiredOffers).toBeGreaterThanOrEqual(1);
    expect(cronResult.cascadedOffers).toBeGreaterThanOrEqual(1);

    const accepted = await gameSvc.respondToWaitlistOffer(d.id, singlesGame.id, "ACCEPT");
    expect(accepted.accepted).toBe(true);
    expect(accepted.gameStatus).toBe("FULL");

    const approvalGame = await gameSvc.createGame(a.id, {
      sport: "BADMINTON",
      gameType: "DOUBLES",
      date: addDays(kolkataParts().date, 4),
      period: "MORNING",
      startTime: "07:00",
      maxPlayers: 4,
      joinMode: "APPROVAL",
    });
    const reqRes = await gameSvc.joinGame(b.id, approvalGame.id);
    expect(reqRes.outcome).toBe("REQUESTED");
    const reviewed = await gameSvc.reviewJoinRequest(a.id, "MEMBER", approvalGame.id, reqRes.participant.id, "APPROVE");
    expect(reviewed.participantStatus).toBe("CONFIRMED");

    for (let i = 0; i < 3; i += 1) {
      const g = await gameSvc.createGame(a.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: addDays(kolkataParts().date, 6 + i),
        period: "MORNING",
        startTime: "07:00",
        maxPlayers: 2,
        joinMode: "OPEN",
      });
      await gameSvc.joinGame(d.id, g.id);
      await gameSvc.recordGameAttendance(staff.id, "STAFF", g.id, [
        { userId: a.id, status: "PRESENT" },
        { userId: d.id, status: "ABSENT" },
      ]);
    }
    const profileD = await prisma.playerProfile.findUniqueOrThrow({ where: { userId: d.id } });
    expect(profileD.noShowCount).toBe(3);
    expect(profileD.flaggedForReview).toBe(true);
  });

  it("enforces role permissions on courts, morning-only yoga capacity, and manual basketball floor conversion/restore", async () => {
    const member = await createActiveMember("Facility Member", "fac.member@example.com");
    const staff = await authSvc.registerAccount({
      name: "Facility Staff",
      email: "fac.staff@example.com",
      password: "Password#123",
    });
    await prisma.user.update({ where: { id: staff.id }, data: { role: "STAFF" } });
    const admin = await authSvc.registerAccount({
      name: "Facility Admin",
      email: "fac.admin@example.com",
      password: "Password#123",
    });
    await prisma.user.update({ where: { id: admin.id }, data: { role: "ADMINISTRATOR" } });

    const b1 = await prisma.court.findFirstOrThrow({ where: { code: "B1" } });

    await expect(
      facilitySvc.updateCourtStatus(member.id, "MEMBER", b1.id, { status: "OCCUPIED" }),
    ).rejects.toThrow(/permission|staff/i);
    await expect(
      facilitySvc.scheduleBasketballSession(staff.id, "STAFF", {
        startsAt: new Date(Date.now() + 3_600_000),
        endsAt: new Date(Date.now() + 7_200_000),
        publish: true,
      }),
    ).rejects.toThrow(/management/i);
    await expect(
      facilitySvc.createYogaSession(staff.id, "STAFF", {
        title: "Unauthorized Staff Yoga",
        startsAt: new Date(`${addDays(kolkataParts().date, 5)}T07:00:00+05:30`),
        endsAt: new Date(`${addDays(kolkataParts().date, 5)}T08:00:00+05:30`),
        capacity: 10,
      }),
    ).rejects.toThrow(/admin|management/i);
    await expect(
      paymentSvc.verifyOfflinePayment(staff.id, "STAFF", "nonexistent", "APPROVE"),
    ).rejects.toThrow(/admin/i);

    const guardsMod = await import("@/server/guards");
    expect(() =>
      guardsMod.assertSameOrigin(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { origin: "https://evil.example.com", host: "stadium.local" },
        }),
      ),
    ).toThrow(/cross-origin request blocked/i);

    const updatedCourt = await facilitySvc.updateCourtStatus(staff.id, "STAFF", b1.id, {
      status: "OCCUPIED",
      note: "Match in play",
    });
    expect(updatedCourt.status).toBe("OCCUPIED");

    const dayIso = addDays(kolkataParts().date, 5);
    await expect(
      facilitySvc.createYogaSession(admin.id, "ADMINISTRATOR", {
        title: "Invalid Evening Yoga",
        startsAt: new Date(`${dayIso}T18:00:00+05:30`),
        endsAt: new Date(`${dayIso}T19:00:00+05:30`),
        capacity: 10,
      }),
    ).rejects.toThrow(/morning/i);

    const morningYoga = await facilitySvc.createYogaSession(admin.id, "ADMINISTRATOR", {
      title: "Morning Mobility",
      startsAt: new Date(`${dayIso}T07:00:00+05:30`),
      endsAt: new Date(`${dayIso}T08:00:00+05:30`),
      capacity: 1,
    });
    await facilitySvc.registerForYoga(member.id, morningYoga.id);
    const secondMember = await createActiveMember("Yoga Second", "yoga2@example.com");
    await expect(facilitySvc.registerForYoga(secondMember.id, morningYoga.id)).rejects.toThrow(/capacity/i);

    const interestRes = await facilitySvc.setBasketballInterest(member.id, true, "Evening 5v5");
    expect(interestRes.interested).toBe(true);
    const courtsBeforeApproval = await prisma.court.findMany({ where: { facility: { kind: "BADMINTON" } } });
    expect(courtsBeforeApproval.every((c) => c.status !== "BASKETBALL")).toBe(true);

    const bbStart = new Date(`${dayIso}T19:00:00+05:30`);
    const bbEnd = new Date(`${dayIso}T20:30:00+05:30`);
    const bbSession = await facilitySvc.scheduleBasketballSession(admin.id, "ADMINISTRATOR", {
      startsAt: bbStart,
      endsAt: bbEnd,
      notes: "Full court conversion",
      publish: true,
    });

    const courtsDuring = await prisma.court.findMany({ where: { facility: { kind: "BADMINTON" } } });
    expect(courtsDuring.every((c) => c.status === "BASKETBALL")).toBe(true);

    await expect(
      gameSvc.createGame(member.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: dayIso,
        period: "EVENING",
        startTime: "19:30",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/basketball/i);

    await facilitySvc.toggleBasketballSessionState(admin.id, "ADMINISTRATOR", bbSession.id, "END");
    const courtsAfter = await prisma.court.findMany({ where: { facility: { kind: "BADMINTON" } } });
    expect(courtsAfter.every((c) => c.status === "AVAILABLE")).toBe(true);
  });

  it("supports automatic Badminton Room PINs, rate-limited PIN lookup, join requests, and teamApproval concurrency guards", async () => {
    await resetTestDatabase();
    const rateLimitMod = await import("@/server/rate-limit");
    rateLimitMod.resetRateLimits();

    const organizer = await createActiveMember("Pin Organizer", "pinorg@example.com");
    const mate = await createActiveMember("Pin Teammate", "pinmate@example.com");
    const req1 = await createActiveMember("Pin Requester One", "pinreq1@example.com");
    const req2 = await createActiveMember("Pin Requester Two", "pinreq2@example.com");
    const req3 = await createActiveMember("Pin Requester Three", "pinreq3@example.com");
    const blocked = await createActiveMember("Pin Blocked", "pinblocked@example.com");
    const pendingUser = await authSvc.registerAccount({
      name: "Pending Pin User",
      email: "pinpending@example.com",
      password: "MemberPass#2026",
    });

    await prisma.userBlock.create({
      data: { blockerId: organizer.id, blockedId: blocked.id },
    });

    const date = addDays(kolkataParts().date, 4);

    // 1. Automatic 4–6 digit numeric non-sequential Room PIN for Badminton only + 2. Active uniqueness
    const createdBatch = await Promise.all([
      gameSvc.createGame(organizer.id, {
        sport: "BADMINTON",
        gameType: "DOUBLES",
        date,
        period: "MORNING",
        startTime: "06:30",
        maxPlayers: 4,
        joinMode: "OPEN",
        teamApproval: false,
      }),
      gameSvc.createGame(mate.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: addDays(date, 1),
        period: "MORNING",
        startTime: "07:00",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
      gameSvc.createGame(req1.id, {
        sport: "TABLE_TENNIS",
        gameType: "SINGLES",
        date: addDays(date, 2),
        period: "EVENING",
        startTime: "18:00",
        maxPlayers: 2,
        joinMode: "OPEN",
      }),
    ]);

    const doublesGame = createdBatch[0];
    const singlesGame = createdBatch[1];
    const ttGame = createdBatch[2];

    expect(doublesGame.roomPin).toMatch(/^\d{4,6}$/);
    expect(singlesGame.roomPin).toMatch(/^\d{4,6}$/);
    expect(doublesGame.roomPin).not.toBe(singlesGame.roomPin);
    expect(Math.abs(Number(doublesGame.roomPin) - Number(singlesGame.roomPin))).not.toBe(1);
    expect(ttGame.roomPin).toBeNull();

    // 9 & 10. Capacity bounds on create
    await expect(
      gameSvc.createGame(req2.id, {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: addDays(date, 3),
        period: "EVENING",
        startTime: "19:00",
        maxPlayers: 4,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/singles.*2/i);

    await expect(
      gameSvc.createGame(req2.id, {
        sport: "BADMINTON",
        gameType: "DOUBLES",
        date: addDays(date, 3),
        period: "EVENING",
        startTime: "19:00",
        maxPlayers: 5,
        joinMode: "OPEN",
      }),
    ).rejects.toThrow(/doubles.*4/i);

    // 3. Valid PIN lookup returns game details + vacancies
    const lookup = await gameSvc.lookupGameByPin(req1.id, doublesGame.roomPin!);
    expect(lookup.id).toBe(doublesGame.id);
    expect(lookup.vacancies).toBe(3);
    expect(lookup.canRequestJoin).toBe(true);

    // 4. Invalid / blocked / non-active membership lookups rejected cleanly; rate limiting blocks brute-force
    await expect(gameSvc.lookupGameByPin(req1.id, "000000")).rejects.toThrow(/no active badminton game/i);
    await expect(gameSvc.lookupGameByPin(req1.id, "12")).rejects.toThrow(/no active badminton game/i);
    await expect(gameSvc.lookupGameByPin(blocked.id, doublesGame.roomPin!)).rejects.toThrow(/no active badminton game/i);
    const pendingLookup = await gameSvc.lookupGameByPin(pendingUser.id, doublesGame.roomPin!);
    expect(pendingLookup.canRequestJoin).toBe(false);
    expect(pendingLookup.joinBlockedReason).toMatch(/membership/i);
    await expect(
      gameSvc.joinGame(pendingUser.id, doublesGame.id, {
        requestOnly: true,
        roomPin: doublesGame.roomPin!,
      }),
    ).rejects.toThrow(/membership/i);

    for (let i = 0; i < 12; i += 1) {
      expect(rateLimitMod.rateLimit(`pin-lookup:${req1.id}:127.0.0.1`, 12, 60_000).ok).toBe(true);
    }
    expect(rateLimitMod.rateLimit(`pin-lookup:${req1.id}:127.0.0.1`, 12, 60_000).ok).toBe(false);

    // 5. Joining via Room PIN creates REQUESTED even on OPEN game, and rejects duplicate request
    const pinJoinRes = await gameSvc.joinGame(req1.id, doublesGame.id, {
      requestOnly: true,
      roomPin: doublesGame.roomPin!,
    });
    expect(pinJoinRes.outcome).toBe("REQUESTED");
    await expect(
      gameSvc.joinGame(req1.id, doublesGame.id, {
        requestOnly: true,
        roomPin: doublesGame.roomPin!,
      }),
    ).rejects.toThrow(/awaiting approval/i);

    // 8. Team approval disabled: confirmed teammate cannot approve
    const mateJoin = await gameSvc.joinGame(mate.id, doublesGame.id);
    expect(mateJoin.outcome).toBe("CONFIRMED");

    const req1Row = await prisma.gameParticipant.findUniqueOrThrow({
      where: { gameId_userId: { gameId: doublesGame.id, userId: req1.id } },
    });
    await expect(
      gameSvc.reviewJoinRequest(mate.id, "MEMBER", doublesGame.id, req1Row.id, "APPROVE"),
    ).rejects.toThrow(/organizer|administrator/i);

    // 6. Organiser can decline & approve, notifying applicant
    await gameSvc.reviewJoinRequest(organizer.id, "MEMBER", doublesGame.id, req1Row.id, "DECLINE");
    const declineNotif = await prisma.notification.findFirst({
      where: { userId: req1.id, type: "JOIN_REQUEST_DECLINED" },
    });
    expect(declineNotif).not.toBeNull();

    // Waitlisted request re-entry after decline -> approve via Team Approval enabled
    await gameSvc.updateTeamApproval(organizer.id, "MEMBER", doublesGame.id, true);
    await gameSvc.joinGame(req1.id, doublesGame.id, { requestOnly: true, roomPin: doublesGame.roomPin! });
    const req1Again = await prisma.gameParticipant.findUniqueOrThrow({
      where: { gameId_userId: { gameId: doublesGame.id, userId: req1.id } },
    });
    // Requester cannot self-approve even with teamApproval enabled
    await expect(
      gameSvc.reviewJoinRequest(req1.id, "MEMBER", doublesGame.id, req1Again.id, "APPROVE"),
    ).rejects.toThrow(/organizer|participants/i);

    // 7. Teammate approves when teamApproval=true
    const teamApproved = await gameSvc.reviewJoinRequest(
      mate.id,
      "MEMBER",
      doublesGame.id,
      req1Again.id,
      "APPROVE",
    );
    expect(teamApproved.status).toBe("OPEN"); // 3 of 4 filled

    // 16. Concurrent approval attempts on the final open slot (strictly 1 succeeds, 1 fails)
    await gameSvc.joinGame(req2.id, doublesGame.id, { requestOnly: true, roomPin: doublesGame.roomPin! });
    await gameSvc.joinGame(req3.id, doublesGame.id, { requestOnly: true, roomPin: doublesGame.roomPin! });
    const req2Row = await prisma.gameParticipant.findUniqueOrThrow({
      where: { gameId_userId: { gameId: doublesGame.id, userId: req2.id } },
    });
    const req3Row = await prisma.gameParticipant.findUniqueOrThrow({
      where: { gameId_userId: { gameId: doublesGame.id, userId: req3.id } },
    });

    const race = await Promise.allSettled([
      gameSvc.reviewJoinRequest(organizer.id, "MEMBER", doublesGame.id, req2Row.id, "APPROVE"),
      gameSvc.reviewJoinRequest(mate.id, "MEMBER", doublesGame.id, req3Row.id, "APPROVE"),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.filter((r) => r.status === "rejected")).toHaveLength(1);

    const confirmedAfterRace = await prisma.gameParticipant.count({
      where: { gameId: doublesGame.id, status: "CONFIRMED" },
    });
    expect(confirmedAfterRace).toBe(4);

    // 11. Full game rejects PIN join requests & marks lookup non-requestable
    const extraPlayer = await createActiveMember("Pin Full Tester", "pinfull@example.com");
    const fullLookup = await gameSvc.lookupGameByPin(extraPlayer.id, doublesGame.roomPin!);
    expect(fullLookup.vacancies).toBe(0);
    expect(fullLookup.canRequestJoin).toBe(false);
    await expect(
      gameSvc.joinGame(extraPlayer.id, doublesGame.id, { requestOnly: true, roomPin: doublesGame.roomPin! }),
    ).rejects.toThrow(/full|no longer accepting/i);

    // 12. Cancelled / completed / past game rejection
    await gameSvc.cancelGame(organizer.id, "MEMBER", doublesGame.id);
    await expect(gameSvc.lookupGameByPin(extraPlayer.id, doublesGame.roomPin!)).rejects.toThrow(
      /no active badminton game/i,
    );

    await gameSvc.joinGame(extraPlayer.id, singlesGame.id); // fills singles 2/2
    await gameSvc.updateGameLifecycle(mate.id, "MEMBER", singlesGame.id, "START");
    await gameSvc.updateGameLifecycle(mate.id, "MEMBER", singlesGame.id, "COMPLETE");
    await expect(gameSvc.lookupGameByPin(req1.id, singlesGame.roomPin!)).rejects.toThrow(
      /no active badminton game/i,
    );
    await expect(
      gameSvc.joinGame(req1.id, singlesGame.id, { requestOnly: true, roomPin: singlesGame.roomPin! }),
    ).rejects.toThrow(/no longer accepting|ended/i);

    const pastGame = await prisma.game.create({
      data: {
        sport: "BADMINTON",
        gameType: "SINGLES",
        date: new Date("2020-01-01T00:00:00.000Z"),
        period: "MORNING",
        startTime: "07:00",
        maxPlayers: 2,
        joinMode: "OPEN",
        status: "OPEN",
        organizerId: organizer.id,
        roomPin: "519283",
      },
    });
    await expect(gameSvc.lookupGameByPin(req1.id, pastGame.roomPin!)).rejects.toThrow(/no active badminton game/i);
    await expect(
      gameSvc.joinGame(req1.id, pastGame.id, { requestOnly: true, roomPin: pastGame.roomPin! }),
    ).rejects.toThrow(/expired|past/i);
  });

  it("publishes idempotent Badminton GAME_VACANCY notifications respecting blocks, preferences, and read state", async () => {
    await resetTestDatabase();
    const organizer = await createActiveMember("Vacancy Org", "vacorg@example.com");
    const playerA = await createActiveMember("Vacancy Player A", "vaca@example.com");
    const playerB = await createActiveMember("Vacancy Player B", "vacb@example.com");
    const playerC = await createActiveMember("Vacancy Player C", "vacc@example.com");
    const mutedMember = await createActiveMember("Vacancy Muted", "vacmuted@example.com");
    const blockedMember = await createActiveMember("Vacancy Blocked", "vacblocked@example.com");
    const waitlister = await createActiveMember("Vacancy Waitlist", "vacwait@example.com");
    const pendingMember = await authSvc.registerAccount({
      name: "Vacancy Pending",
      email: "vacpending@example.com",
      password: "MemberPass#2026",
    });

    await prisma.notificationPreference.update({
      where: { userId: mutedMember.id },
      data: { mutedTypes: ["GAME_VACANCY"] },
    });
    await prisma.userBlock.create({
      data: { blockerId: organizer.id, blockedId: blockedMember.id },
    });

    const date = addDays(kolkataParts().date, 4);

    // 13a. Creation with unfilled slots triggers vacancy notification with type, date, time, count, View Game link
    const game = await gameSvc.createGame(organizer.id, {
      sport: "BADMINTON",
      gameType: "DOUBLES",
      date,
      period: "EVENING",
      startTime: "18:30",
      maxPlayers: 4,
      joinMode: "OPEN",
    });

    const initialVacancies = await prisma.notification.findMany({
      where: { type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
    });
    const recipientIds = new Set(initialVacancies.map((n) => n.userId));
    expect(recipientIds.has(playerA.id)).toBe(true);
    expect(recipientIds.has(mutedMember.id)).toBe(false);
    expect(recipientIds.has(blockedMember.id)).toBe(false);
    expect(recipientIds.has(pendingMember.id)).toBe(false);
    expect(recipientIds.has(organizer.id)).toBe(false);

    const sampleNotif = initialVacancies.find((n) => n.userId === playerA.id)!;
    expect(sampleNotif.body).toContain("3 players needed for a Badminton Doubles match.");
    expect(sampleNotif.body).toContain("18:30 IST");
    expect(sampleNotif.href).toBe(`/portal/games/${game.id}?source=vacancy`);

    // 14. Idempotency: re-running sync on unchanged vacancySerial sends zero duplicates
    const countBeforeSync = await prisma.notification.count({
      where: { type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
    });
    await gameSvc.syncBadmintonVacancyNotifications(game.id);
    const countAfterSync = await prisma.notification.count({
      where: { type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
    });
    expect(countAfterSync).toBe(countBeforeSync);

    // 13b. Approved participant leaves -> re-publishes updated vacancy count
    await gameSvc.joinGame(playerA.id, game.id);
    await gameSvc.leaveGame(playerA.id, game.id, false);
    const leaveVacancies = await prisma.notification.findMany({
      where: { userId: playerB.id, type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
      orderBy: { createdAt: "desc" },
    });
    expect(leaveVacancies.length).toBeGreaterThanOrEqual(2);

    // 13c. Organizer removes confirmed player -> publishes vacancy notification
    await gameSvc.joinGame(playerB.id, game.id);
    const playerBPart = await prisma.gameParticipant.findUniqueOrThrow({
      where: { gameId_userId: { gameId: game.id, userId: playerB.id } },
    });
    await gameSvc.removeParticipant(organizer.id, "MEMBER", game.id, playerBPart.id);
    const afterRemoveNotif = await prisma.notification.findFirst({
      where: { userId: playerC.id, type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
      orderBy: { createdAt: "desc" },
    });
    expect(afterRemoveNotif?.body).toContain("3 players needed for a Badminton Doubles match.");

    // 13d & 14. Fill roster -> stops vacancy alerts; waitlist offer decline with open slot triggers 1-open vacancy alert
    await gameSvc.joinGame(playerA.id, game.id);
    await gameSvc.joinGame(playerB.id, game.id);
    await gameSvc.joinGame(playerC.id, game.id); // now 4/4 FULL
    const fullCount = await prisma.notification.count({
      where: { type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
    });
    await gameSvc.syncBadmintonVacancyNotifications(game.id);
    expect(
      await prisma.notification.count({
        where: { type: "GAME_VACANCY", dedupeKey: { startsWith: `vacancy:${game.id}:` } },
      }),
    ).toBe(fullCount);

    await gameSvc.joinWaitlist(waitlister.id, game.id);
    await gameSvc.leaveGame(playerC.id, game.id, true); // offers spot to waitlister
    await gameSvc.respondToWaitlistOffer(waitlister.id, game.id, "DECLINE"); // open slot remains!
    const oneOpenNotif = await prisma.notification.findFirst({
      where: {
        userId: playerC.id,
        type: "GAME_VACANCY",
        dedupeKey: { startsWith: `vacancy:${game.id}:` },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(oneOpenNotif?.body).toContain("1 player required for Badminton Doubles.");

    // 17. Marking notifications read sets readAt
    const marked = await prisma.notification.updateMany({
      where: { userId: playerA.id, readAt: null },
      data: { readAt: new Date() },
    });
    expect(marked.count).toBeGreaterThan(0);
    const unreadRemaining = await prisma.notification.count({
      where: { userId: playerA.id, readAt: null },
    });
    expect(unreadRemaining).toBe(0);
  });

  it("enforces Phase 2 Owner, Manager, Staff, Member, and unauthenticated RBAC boundaries end-to-end", async () => {
    const owner = await createActiveMember("Phase2 Owner", "p2owner@stadium.local");
    await prisma.user.update({ where: { id: owner.id }, data: { role: "SUPER_ADMINISTRATOR" } });

    const manager = await createActiveMember("Phase2 Manager", "p2manager@stadium.local");
    await prisma.user.update({ where: { id: manager.id }, data: { role: "ADMINISTRATOR" } });

    const peerManager = await createActiveMember("Peer Manager", "p2peer@stadium.local");
    await prisma.user.update({ where: { id: peerManager.id }, data: { role: "ADMINISTRATOR" } });

    const staff = await createActiveMember("Phase2 Badminton Staff", "p2staff@stadium.local");
    await prisma.user.update({ where: { id: staff.id }, data: { role: "STAFF" } });

    const member = await createActiveMember("Phase2 Member", "p2member@stadium.local");

    const [badminton, gym, tt, gymFacility] = await Promise.all([
      prisma.court.findFirstOrThrow({ where: { code: "B1" }, include: { facility: true } }),
      prisma.facility.findFirstOrThrow({ where: { kind: "GYM" } }),
      prisma.court.findFirstOrThrow({ where: { code: "TT1" }, include: { facility: true } }),
      prisma.facility.findFirstOrThrow({ where: { kind: "GYM" } }),
    ]);

    const { SESSION_COOKIE_NAME } = await import("@/server/session-cookie");
    const memberPatchRoute = await import("@/app/api/admin/members/[id]/route");
    const assignmentsRoute = await import("@/app/api/admin/staff-assignments/route");
    const staffMembershipsRoute = await import("@/app/api/staff/memberships/route");
    const staffReportPatchRoute = await import("@/app/api/staff/reports/[id]/route");
    const settingsPatchRoute = await import("@/app/api/admin/settings/route");
    const auditMod = await import("@/server/audit");
    const guardsMod = await import("@/server/guards");

    async function withSession(userId: string | null, fn: () => Promise<void>) {
      mockCookieValues.clear();
      if (userId) {
        const { token } = await authSvc.startSession(userId);
        mockCookieValues.set(SESSION_COOKIE_NAME, token);
      }
      try {
        await fn();
      } finally {
        mockCookieValues.clear();
      }
    }

    // 1. Unauthenticated access rejected with 401 across protected endpoints
    await withSession(null, async () => {
      const resMembers = await staffMembershipsRoute.GET(new Request("https://stadium.local/api/staff/memberships?q=Phase2"));
      expect(resMembers.status).toBe(401);

      const resPatch = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${member.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ blocked: true }),
        }),
        { params: Promise.resolve({ id: member.id }) },
      );
      expect(resPatch.status).toBe(401);

      const resSettings = await settingsPatchRoute.PATCH(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ entries: { "stadium.name": "Hacked" } }),
        }),
      );
      expect(resSettings.status).toBe(401);
    });

    // 2. Member rejected with 403 across staff & admin endpoints
    await withSession(member.id, async () => {
      const resLookup = await staffMembershipsRoute.GET(
        new Request("https://stadium.local/api/staff/memberships?q=Phase2"),
      );
      expect(resLookup.status).toBe(403);

      const resAssign = await assignmentsRoute.POST(
        new Request("https://stadium.local/api/admin/staff-assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ userId: staff.id, facilityId: badminton.facilityId, action: "ASSIGN" }),
        }),
      );
      expect(resAssign.status).toBe(403);
    });

    // 3. Manager privileges & hard Owner boundaries
    await withSession(manager.id, async () => {
      // Manager CAN assign Badminton facility scope to Staff
      const resAssignOk = await assignmentsRoute.POST(
        new Request("https://stadium.local/api/admin/staff-assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ userId: staff.id, facilityId: badminton.facilityId, action: "ASSIGN" }),
        }),
      );
      expect(resAssignOk.status).toBe(200);

      // Manager CANNOT assign StaffAssignments on Owner or peer Manager
      const resAssignOwner = await assignmentsRoute.POST(
        new Request("https://stadium.local/api/admin/staff-assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ userId: owner.id, facilityId: badminton.facilityId, action: "ASSIGN" }),
        }),
      );
      expect(resAssignOwner.status).toBe(403);

      // Manager CANNOT block/modify Owner or peer Manager
      const resBlockOwner = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${owner.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ blocked: true }),
        }),
        { params: Promise.resolve({ id: owner.id }) },
      );
      expect(resBlockOwner.status).toBe(403);

      const resBlockPeer = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${peerManager.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ membershipStatus: "SUSPENDED" }),
        }),
        { params: Promise.resolve({ id: peerManager.id }) },
      );
      expect(resBlockPeer.status).toBe(403);

      // Manager CANNOT promote Member to Manager/Owner or grant deskPaymentAuthorized
      const resPromoteMgr = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${member.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ role: "ADMINISTRATOR" }),
        }),
        { params: Promise.resolve({ id: member.id }) },
      );
      expect(resPromoteMgr.status).toBe(403);

      const resGrantDeskPay = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${staff.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ deskPaymentAuthorized: true }),
        }),
        { params: Promise.resolve({ id: staff.id }) },
      );
      expect(resGrantDeskPay.status).toBe(403);

      // Manager CANNOT modify critical system/pricing settings
      const resSettings = await settingsPatchRoute.PATCH(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ entries: { "membership.monthly_paise": "90000" } }),
        }),
      );
      expect(resSettings.status).toBe(403);

      // Manager CAN extend Member membership
      const resExtend = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${member.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ extendDays: 10 }),
        }),
        { params: Promise.resolve({ id: member.id }) },
      );
      expect(resExtend.status).toBe(200);
    });

    // 4. Staff facility scoping (assigned to BADMINTON) & PII minimization
    await expect(
      facilitySvc.updateCourtStatus(staff.id, "STAFF", tt.id, { status: "OCCUPIED" }),
    ).rejects.toThrow(/not assigned to operate this facility/i);
    await expect(
      facilitySvc.recordCheckIn(staff.id, "STAFF", {
        memberId: member.id,
        facilityKind: "GYM",
        action: "IN",
      }),
    ).rejects.toThrow(/not assigned to operate this facility/i);

    // Allowed on assigned BADMINTON facility
    const updatedB1 = await facilitySvc.updateCourtStatus(staff.id, "STAFF", badminton.id, {
      status: "OCCUPIED",
      note: "Doubles session",
    });
    expect(updatedB1.status).toBe("OCCUPIED");
    const badmintonCheckIn = await facilitySvc.recordCheckIn(staff.id, "STAFF", {
      memberId: member.id,
      facilityKind: "BADMINTON",
      courtId: badminton.id,
      action: "IN",
    });
    expect(badmintonCheckIn.facilityId).toBe(badminton.facilityId);

    // Scoped Staff report patching (Badminton allowed, Gym rejected)
    const gymReport = await prisma.facilityReport.create({
      data: {
        facilityId: gymFacility.id,
        reportedById: member.id,
        description: "Rowing handle worn",
      },
    });
    const badmintonReport = await prisma.facilityReport.create({
      data: {
        facilityId: badminton.facilityId,
        reportedById: member.id,
        description: "Court 1 side LED flickering",
      },
    });

    await withSession(staff.id, async () => {
      const current = await guardsMod.getCurrentUser();
      expect(current?.assignedFacilityKinds).toEqual(["BADMINTON"]);
      expect(guardsMod.hasFacilityScope(current!, badminton.facilityId)).toBe(true);
      expect(guardsMod.hasFacilityScope(current!, gym.id)).toBe(false);

      // Scoped membership lookup returns minimal fields WITHOUT email/passwordHash
      const resLookup = await staffMembershipsRoute.GET(
        new Request("https://stadium.local/api/staff/memberships?q=Phase2"),
      );
      expect(resLookup.status).toBe(200);
      const payload = (await resLookup.json()) as { members: Array<Record<string, unknown>> };
      expect(payload.members.length).toBeGreaterThan(0);
      expect(payload.members[0]).not.toHaveProperty("email");
      expect(payload.members[0]).not.toHaveProperty("passwordHash");
      expect(payload.members[0]).toHaveProperty("membershipStatus");

      const resGymReport = await staffReportPatchRoute.PATCH(
        new Request(`https://stadium.local/api/staff/reports/${gymReport.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ status: "ACKNOWLEDGED" }),
        }),
        { params: Promise.resolve({ id: gymReport.id }) },
      );
      expect(resGymReport.status).toBe(403);

      const resBadmintonReport = await staffReportPatchRoute.PATCH(
        new Request(`https://stadium.local/api/staff/reports/${badmintonReport.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ status: "ACKNOWLEDGED" }),
        }),
        { params: Promise.resolve({ id: badmintonReport.id }) },
      );
      expect(resBadmintonReport.status).toBe(200);
    });

    // 5. Owner grants deskPaymentAuthorized to Staff -> Staff verifies offline payment; revoking stops it; deactivation kills sessions
    const offlineReq = await paymentSvc.submitOfflinePayment(
      member.id,
      "PHASE2-UTR-100",
    );

    await expect(
      paymentSvc.verifyOfflinePayment(staff.id, "STAFF", offlineReq.id, "APPROVE"),
    ).rejects.toThrow(/desk-authorized staff/i);

    await withSession(owner.id, async () => {
      const resGrant = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${staff.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ deskPaymentAuthorized: true }),
        }),
        { params: Promise.resolve({ id: staff.id }) },
      );
      expect(resGrant.status).toBe(200);

      const resOwnerSettings = await settingsPatchRoute.PATCH(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ entries: { "stadium.tagline": "Owner Verified Stadium" } }),
        }),
      );
      expect(resOwnerSettings.status).toBe(200);
    });

    const verifiedOffline = await paymentSvc.verifyOfflinePayment(
      staff.id,
      "STAFF",
      offlineReq.id,
      "APPROVE",
    );
    expect(verifiedOffline.payment.status).toBe("PAID");

    // Blocking a peer Manager revokes their sessions and logs sanitized before/after audit state
    const { token: peerToken } = await authSvc.startSession(peerManager.id);
    expect(await authSvc.userForToken(peerToken)).not.toBeNull();

    await withSession(owner.id, async () => {
      const resBlock = await memberPatchRoute.PATCH(
        new Request(`https://stadium.local/api/admin/members/${peerManager.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            blocked: true,
            deactivatedReason: "Contract concluded",
          }),
        }),
        { params: Promise.resolve({ id: peerManager.id }) },
      );
      expect(resBlock.status).toBe(200);
    });
    expect(await authSvc.userForToken(peerToken)).toBeNull();

    // Audit secret redaction check
    await auditMod.audit(
      owner.id,
      "security.test_redaction",
      "User",
      peerManager.id,
      { password: "raw-secret-password", nested: { apiToken: "secret-tok", note: "safe" } },
      { beforeState: { blocked: false, signature: "abc" }, afterState: { blocked: true }, ipAddress: "127.0.0.1" },
    );
    const savedAudit = await prisma.adminAuditLog.findFirstOrThrow({
      where: { action: "security.test_redaction", entityId: peerManager.id },
    });
    expect(JSON.stringify(savedAudit.metadata)).not.toContain("raw-secret-password");
    expect(JSON.stringify(savedAudit.metadata)).not.toContain("secret-tok");
    expect(JSON.stringify(savedAudit.beforeState)).not.toContain("abc");
    expect(savedAudit.ipAddress).toBe("127.0.0.1");
  });

  it("verifies Phases 3-6 staff creation/reset, facility schedules, audited PINs, refunds, events, content, and exports", async () => {
    const owner = await createActiveMember("Stadium Owner", "p36owner@stadium.local");
    await prisma.user.update({ where: { id: owner.id }, data: { role: "SUPER_ADMINISTRATOR" } });

    const manager = await createActiveMember("Stadium Manager", "p36mgr@stadium.local");
    await prisma.user.update({ where: { id: manager.id }, data: { role: "ADMINISTRATOR" } });

    const member = await createActiveMember("Event & Refund Member", "p36member@stadium.local");
    const badmintonFacility = await prisma.facility.findFirstOrThrow({ where: { kind: "BADMINTON" } });
    const gymFacility = await prisma.facility.findFirstOrThrow({ where: { kind: "GYM" } });

    const { SESSION_COOKIE_NAME } = await import("@/server/session-cookie");
    const staffCreateRoute = await import("@/app/api/admin/staff/route");
    const staffResetRoute = await import("@/app/api/admin/staff/[id]/reset-password/route");
    const facilityPatchRoute = await import("@/app/api/admin/facilities/[kind]/route");
    const pinAuditRoute = await import("@/app/api/admin/games/[id]/pin-audit/route");
    const notifyExpiryRoute = await import("@/app/api/admin/memberships/notify-expiry/route");
    const refundRoute = await import("@/app/api/admin/payments/[id]/refund/route");
    const adminEventsRoute = await import("@/app/api/admin/events/route");
    const eventRegRoute = await import("@/app/api/events/[id]/register/route");
    const settingsRoute = await import("@/app/api/admin/settings/route");
    const exportRoute = await import("@/app/api/admin/reports/export/route");
    const analyticsMod = await import("@/server/admin-analytics");

    async function asUser(userId: string, fn: () => Promise<void>) {
      mockCookieValues.clear();
      const { token } = await authSvc.startSession(userId);
      mockCookieValues.set(SESSION_COOKIE_NAME, token);
      try {
        await fn();
      } finally {
        mockCookieValues.clear();
      }
    }

    // Phase 3: Staff creation & password reset (Owner only)
    await asUser(manager.id, async () => {
      const resMgrCreate = await staffCreateRoute.POST(
        new Request("https://stadium.local/api/admin/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            name: "Should Fail",
            email: "blocked@stadium.local",
            password: "StaffPass#2026!",
            role: "STAFF",
          }),
        }),
      );
      expect(resMgrCreate.status).toBe(403);
    });

    let createdStaffId = "";
    await asUser(owner.id, async () => {
      const resOwnerCreate = await staffCreateRoute.POST(
        new Request("https://stadium.local/api/admin/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            name: "Gym Coordinator",
            email: "gym.staff@stadium.local",
            phone: "9880011223",
            password: "InitialStaff#2026",
            role: "STAFF",
            facilityIds: [gymFacility.id],
          }),
        }),
      );
      expect(resOwnerCreate.status).toBe(201);
      const createdJson = (await resOwnerCreate.json()) as { user: { id: string } };
      createdStaffId = createdJson.user.id;
    });

    // Session invalidation + new password login + no secret leakage in audit log
    const { token: staffOldToken } = await authSvc.startSession(createdStaffId);
    await asUser(owner.id, async () => {
      const resReset = await staffResetRoute.POST(
        new Request(`https://stadium.local/api/admin/staff/${createdStaffId}/reset-password`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ password: "RotatedStaff#2026" }),
        }),
        { params: Promise.resolve({ id: createdStaffId }) },
      );
      expect(resReset.status).toBe(200);
    });
    expect(await authSvc.userForToken(staffOldToken)).toBeNull();
    const authedNew = await authSvc.authenticate("gym.staff@stadium.local", "RotatedStaff#2026");
    expect(authedNew.id).toBe(createdStaffId);
    const resetAudit = await prisma.adminAuditLog.findFirstOrThrow({
      where: { action: "staff.password_reset", entityId: createdStaffId },
    });
    expect(JSON.stringify(resetAudit.metadata)).not.toContain("RotatedStaff#2026");

    // Phase 4: Facility schedule update + Audited Room PIN inspection scoping
    await asUser(manager.id, async () => {
      const resFac = await facilityPatchRoute.PATCH(
        new Request("https://stadium.local/api/admin/facilities/badminton", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            summary: "4 Yonex Pro Courts",
            imageUrl: "/images/hero-badminton.jpg",
            schedules: [{ dayOfWeek: 1, period: "MORNING", opensAt: "06:00", closesAt: "10:00", provisional: false }],
          }),
        }),
        { params: Promise.resolve({ kind: "badminton" }) },
      );
      expect(resFac.status).toBe(200);
    });
    const updatedSchedule = await prisma.facilitySchedule.findUnique({
      where: {
        facilityId_dayOfWeek_period: { facilityId: badmintonFacility.id, dayOfWeek: 1, period: "MORNING" },
      },
    });
    expect(updatedSchedule?.opensAt).toBe("06:00");

    const slotDate = addDays(kolkataParts().date, 4);
    const game = await gameSvc.createGame(member.id, {
      sport: "BADMINTON",
      gameType: "DOUBLES",
      date: slotDate,
      period: "EVENING",
      startTime: "18:30",
      maxPlayers: 4,
      joinMode: "OPEN",
    });

    // Gym-assigned staff blocked from Badminton PIN reveal (403); Manager succeeds & writes audit log
    await asUser(createdStaffId, async () => {
      const resDeniedPin = await pinAuditRoute.POST(
        new Request(`https://stadium.local/api/admin/games/${game.id}/pin-audit`, {
          method: "POST",
          headers: { origin: "https://stadium.local", host: "stadium.local" },
        }),
        { params: Promise.resolve({ id: game.id }) },
      );
      expect(resDeniedPin.status).toBe(403);
    });
    await asUser(manager.id, async () => {
      const resPin = await pinAuditRoute.POST(
        new Request(`https://stadium.local/api/admin/games/${game.id}/pin-audit`, {
          method: "POST",
          headers: { origin: "https://stadium.local", host: "stadium.local" },
        }),
        { params: Promise.resolve({ id: game.id }) },
      );
      expect(resPin.status).toBe(200);
      const pinBody = (await resPin.json()) as { roomPin: string };
      expect(pinBody.roomPin).toBe(game.roomPin);
    });
    const pinLog = await prisma.adminAuditLog.findFirst({
      where: { action: "game.pin_reveal", entityId: game.id },
    });
    expect(pinLog).not.toBeNull();

    // Phase 5: Expiry reminder dispatch + Audited Refund workflow
    const soonDate = new Date(Date.now() + 2 * 86_400_000);
    await prisma.membership.update({
      where: { userId: member.id },
      data: { status: "ACTIVE", expiresAt: soonDate },
    });
    await asUser(manager.id, async () => {
      const resExp1 = await notifyExpiryRoute.POST(
        new Request("https://stadium.local/api/admin/memberships/notify-expiry", {
          method: "POST",
          headers: { origin: "https://stadium.local", host: "stadium.local" },
        }),
      );
      expect(resExp1.status).toBe(200);
      const body1 = (await resExp1.json()) as { notified: number };
      expect(body1.notified).toBeGreaterThanOrEqual(1);

      // Idempotent same-day check
      const resExp2 = await notifyExpiryRoute.POST(
        new Request("https://stadium.local/api/admin/memberships/notify-expiry", {
          method: "POST",
          headers: { origin: "https://stadium.local", host: "stadium.local" },
        }),
      );
      const body2 = (await resExp2.json()) as { notified: number };
      expect(body2.notified).toBe(0);
    });

    // Reactivate member & complete a sandbox payment to test safe refund workflow
    await prisma.membership.update({
      where: { userId: member.id },
      data: { status: "ACTIVE", expiresAt: new Date(Date.now() + 30 * 86_400_000) },
    });
    const paidOrder = await paymentSvc.createOnlinePaymentOrder(member.id);
    if (paidOrder.mode !== "sandbox") throw new Error("Expected sandbox order");
    const paidResult = await paymentSvc.verifyOnlinePayment(member.id, {
      orderId: paidOrder.orderId,
      paymentId: paidOrder.suggestedPaymentId,
      signature: paidOrder.signature,
    });
    const paidId = paidResult.payment.id;

    // Manager CANNOT refund (403); Owner requires reason + reference, succeeds once, blocks duplicate refund
    await asUser(manager.id, async () => {
      const resMgrRefund = await refundRoute.POST(
        new Request(`https://stadium.local/api/admin/payments/${paidId}/refund`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ reason: "Manager unauthorized", refundReference: "REF-1" }),
        }),
        { params: Promise.resolve({ id: paidId }) },
      );
      expect(resMgrRefund.status).toBe(403);
    });

    await asUser(owner.id, async () => {
      const resMissingRef = await refundRoute.POST(
        new Request(`https://stadium.local/api/admin/payments/${paidId}/refund`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ reason: "Duplicate debit adjustment" }),
        }),
        { params: Promise.resolve({ id: paidId }) },
      );
      expect(resMissingRef.status).toBe(400);

      const resOkRefund = await refundRoute.POST(
        new Request(`https://stadium.local/api/admin/payments/${paidId}/refund`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            reason: "Duplicate debit adjustment",
            refundReference: "UTR-REV-9988",
            revokeMembership: false,
          }),
        }),
        { params: Promise.resolve({ id: paidId }) },
      );
      expect(resOkRefund.status).toBe(200);
      const refundJson = (await resOkRefund.json()) as { payment: { status: string; refundReference: string } };
      expect(refundJson.payment.status).toBe("REFUNDED");
      expect(refundJson.payment.refundReference).toBe("UTR-REV-9988");

      const resDupRefund = await refundRoute.POST(
        new Request(`https://stadium.local/api/admin/payments/${paidId}/refund`, {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ reason: "Repeat attempt", refundReference: "UTR-REV-9989" }),
        }),
        { params: Promise.resolve({ id: paidId }) },
      );
      expect(resDupRefund.status).toBe(400);
    });

    // Phase 6: Events CRUD + Registration, Website Content URL guard, Analytics & Exports
    let createdEventId = "";
    await asUser(manager.id, async () => {
      const start = new Date(Date.now() + 7 * 86_400_000);
      const end = new Date(start.getTime() + 4 * 3_600_000);
      const deadline = new Date(start.getTime() - 86_400_000);
      const resEvent = await adminEventsRoute.POST(
        new Request("https://stadium.local/api/admin/events", {
          method: "POST",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            title: "Stadium Winter Badminton Cup",
            sport: "BADMINTON",
            venue: "Main Arena",
            description: "Knockout singles and doubles community tournament.",
            startsAt: start.toISOString(),
            endsAt: end.toISOString(),
            registrationDeadline: deadline.toISOString(),
            capacity: 2,
            status: "PUBLISHED",
          }),
        }),
      );
      expect(resEvent.status).toBe(201);
      const evJson = (await resEvent.json()) as { event: { id: string } };
      createdEventId = evJson.event.id;
    });

    const evNotif = await prisma.notification.findFirst({
      where: { userId: member.id, type: "EVENT_ANNOUNCEMENT" },
    });
    expect(evNotif?.title).toContain("Stadium Winter Badminton Cup");

    await asUser(member.id, async () => {
      const resReg = await eventRegRoute.POST(
        new Request(`https://stadium.local/api/events/${createdEventId}/register`, {
          method: "POST",
          headers: { origin: "https://stadium.local", host: "stadium.local" },
        }),
        { params: Promise.resolve({ id: createdEventId }) },
      );
      expect(resReg.status).toBe(200);
    });

    // Website content rejects unsafe URLs; accepts safe banner
    await asUser(owner.id, async () => {
      const resBadUrl = await settingsRoute.PATCH(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({ entries: { "stadium.hero_image_url": "javascript:alert(1)" } }),
        }),
      );
      expect(resBadUrl.status).toBe(400);

      const resGoodContent = await settingsRoute.PATCH(
        new Request("https://stadium.local/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json", origin: "https://stadium.local", host: "stadium.local" },
          body: JSON.stringify({
            entries: {
              "stadium.banner_title": "Winter Cup Open",
              "stadium.banner_body": "Register under Events before deadline.",
            },
          }),
        }),
      );
      expect(resGoodContent.status).toBe(200);
    });

    // Exports: Manager blocked from financial payments export (403), allowed on members CSV; Owner succeeds on payments XLSX
    await asUser(manager.id, async () => {
      const resMgrPayExport = await exportRoute.GET(
        new Request("https://stadium.local/api/admin/reports/export?dataset=payments&format=csv"),
      );
      expect(resMgrPayExport.status).toBe(403);

      const resMgrMemCsv = await exportRoute.GET(
        new Request("https://stadium.local/api/admin/reports/export?dataset=members&format=csv"),
      );
      expect(resMgrMemCsv.status).toBe(200);
      expect(resMgrMemCsv.headers.get("content-type")).toContain("text/csv");
    });

    await asUser(owner.id, async () => {
      const resOwnerXlsx = await exportRoute.GET(
        new Request("https://stadium.local/api/admin/reports/export?dataset=payments&format=xlsx"),
      );
      expect(resOwnerXlsx.status).toBe(200);
      expect(resOwnerXlsx.headers.get("content-type")).toContain("spreadsheetml.sheet");
      const bytes = new Uint8Array(await resOwnerXlsx.arrayBuffer());
      expect(bytes[0]).toBe(0x50); // ZIP 'P'
      expect(bytes[1]).toBe(0x4b); // ZIP 'K'
    });

    const analytics = await analyticsMod.getDashboardAnalytics();
    expect(analytics.counts.totalMembers).toBeGreaterThan(0);
    expect(analytics.revenue.refundedCount).toBeGreaterThanOrEqual(1);
    expect(analytics.counts.publishedEventsCount).toBeGreaterThanOrEqual(1);
  });
});
