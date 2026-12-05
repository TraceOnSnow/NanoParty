/** Invite links expire: a link handed out once must not admit strangers forever. */
export const DEFAULT_INVITE_TTL_HOURS = 24;

export const INVITE_INVALID_ERROR = "邀请链接无效或已失效";
export const INVITE_EXPIRED_ERROR = "邀请链接已过期，请让房主发一个新链接";

/** When a link issued now stops working; null when links never expire (ttlHours = 0). */
export function inviteExpiry(nowMs: number, ttlHours: number = DEFAULT_INVITE_TTL_HOURS): Date | null {
  return ttlHours > 0 ? new Date(nowMs + ttlHours * 3_600_000) : null;
}

export function inviteExpired(expiresAt: Date | null, nowMs: number): boolean {
  return expiresAt !== null && expiresAt.getTime() <= nowMs;
}
