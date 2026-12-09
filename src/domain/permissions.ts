export const ROLES = ["MEMBER", "STAFF", "ADMINISTRATOR", "SUPER_ADMINISTRATOR"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  MEMBER: "Member",
  STAFF: "Staff",
  ADMINISTRATOR: "Manager",
  SUPER_ADMINISTRATOR: "Owner",
};

export function roleLabel(role: Role): string {
  return ROLE_LABELS[role];
}

export function isManagementRole(role: Role): boolean {
  return role === "ADMINISTRATOR" || role === "SUPER_ADMINISTRATOR";
}

export const ACTIONS = [
  "games.play",
  "courts.update",
  "checkin.verify",
  "customer.status_view",
  "issues.report",
  "attendance.view",
  "members.manage",
  "payments.verify",
  "payments.refund",
  "facilities.manage",
  "yoga.manage",
  "basketball.schedule",
  "announcements.send",
  "events.manage",
  "games.moderate",
  "reports.view",
  "reports.financial",
  "staff.manage",
  "staff.create",
  "staff.reset_password",
  "pricing.update",
  "content.manage",
  "settings.critical",
  "admins.manage",
  "audit.read",
] as const;

export type Action = (typeof ACTIONS)[number];

const GRANTS: Record<Role, Action[]> = {
  MEMBER: ["games.play"],
  STAFF: ["games.play", "courts.update", "checkin.verify", "customer.status_view", "issues.report", "attendance.view"],
  ADMINISTRATOR: [
    "games.play",
    "courts.update",
    "checkin.verify",
    "customer.status_view",
    "issues.report",
    "attendance.view",
    "members.manage",
    "payments.verify",
    "facilities.manage",
    "yoga.manage",
    "basketball.schedule",
    "announcements.send",
    "events.manage",
    "games.moderate",
    "reports.view",
    "staff.manage",
  ],
  SUPER_ADMINISTRATOR: [
    "games.play",
    "courts.update",
    "checkin.verify",
    "customer.status_view",
    "issues.report",
    "attendance.view",
    "members.manage",
    "payments.verify",
    "payments.refund",
    "facilities.manage",
    "yoga.manage",
    "basketball.schedule",
    "announcements.send",
    "events.manage",
    "games.moderate",
    "reports.view",
    "reports.financial",
    "staff.manage",
    "staff.create",
    "staff.reset_password",
    "pricing.update",
    "content.manage",
    "settings.critical",
    "admins.manage",
    "audit.read",
  ],
};

export function can(role: Role, action: Action) {
  return GRANTS[role].includes(action);
}

/** Checks role permissions plus explicit per-account delegations (e.g. desk payment verification for Staff). */
export function hasPermission(
  user: { role: Role; deskPaymentAuthorized?: boolean },
  action: Action,
) {
  if (can(user.role, action)) return true;
  if (user.role === "STAFF" && action === "payments.verify" && Boolean(user.deskPaymentAuthorized)) {
    return true;
  }
  return false;
}

export function assertCan(role: Role, action: Action) {
  if (!can(role, action)) {
    throw new Error("You do not have permission to do that.");
  }
}

const ROLE_RANK: Record<Role, number> = {
  MEMBER: 1,
  STAFF: 2,
  ADMINISTRATOR: 3,
  SUPER_ADMINISTRATOR: 4,
};

/** Managers cannot suspend, block, edit, or reset accounts at or above Manager rank; Owners manage any non-self account. */
export function canManageAccount(actor: Role, targetCurrent: Role, sameUser: boolean) {
  if (sameUser) return false;
  if (actor === "SUPER_ADMINISTRATOR") return true;
  if (actor === "ADMINISTRATOR") {
    return ROLE_RANK[targetCurrent] < ROLE_RANK.ADMINISTRATOR;
  }
  return false;
}

/** An actor may assign only roles strictly below their own, and never their own account. */
export function canAssignRole(actor: Role, targetCurrent: Role, next: Role, sameUser: boolean) {
  if (sameUser) return false;
  if (!can(actor, actor === "SUPER_ADMINISTRATOR" ? "admins.manage" : "staff.manage")) return false;
  if (actor === "ADMINISTRATOR" && (next === "ADMINISTRATOR" || next === "SUPER_ADMINISTRATOR")) return false;
  if (actor === "ADMINISTRATOR" && ROLE_RANK[targetCurrent] >= ROLE_RANK.ADMINISTRATOR) return false;
  return ROLE_RANK[actor] > ROLE_RANK[targetCurrent] || actor === "SUPER_ADMINISTRATOR";
}
