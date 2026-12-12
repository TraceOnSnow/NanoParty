/**
 * Access pass for the direct entry (DIRECT_ORIGIN): an address that reaches this server without
 * the CDN, so it is not open to everyone. The reverse proxy asks GET /api/gate/check before
 * forwarding any request to that address (nginx auth_request); only /join/<token> and /gate are
 * reachable without a pass. A valid, unexpired invite link or the admin password hands out a pass.
 *
 * The pass is a signed expiry time in an HttpOnly cookie. The signing key is derived from the admin
 * password, so changing the password revokes every pass. No new secret has to be managed.
 * Everyone with an invite gets a pass, so the key comes from a slow derivation (scrypt): a pass must
 * not make guessing the admin password cheap.
 */
import { createHmac, scryptSync } from "node:crypto";
import { safeEqual } from "../util/tokens.ts";

export const GATE_COOKIE = "np_gate";
export const GATE_DAYS = 30;

const keys = new Map<string, Buffer>();

/** Derived once per password (about 0.1 s), then reused. */
function signingKey(adminPassword: string): Buffer {
  let key = keys.get(adminPassword);
  if (!key) {
    key = scryptSync(adminPassword, "nanoparty-direct-gate", 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
    if (keys.size >= 4) keys.clear();
    keys.set(adminPassword, key);
  }
  return key;
}

const sign = (adminPassword: string, exp: number) =>
  createHmac("sha256", signingKey(adminPassword)).update(String(exp)).digest("base64url");

export function issueGate(adminPassword: string, nowMs: number, days = GATE_DAYS): string {
  const exp = nowMs + days * 86_400_000;
  return `${exp}.${sign(adminPassword, exp)}`;
}

export function verifyGate(adminPassword: string, value: string | undefined, nowMs: number): boolean {
  const m = value ? /^(\d{1,16})\.([A-Za-z0-9_-]{20,})$/.exec(value) : null;
  if (!m) return false;
  const exp = Number(m[1]);
  return exp > nowMs && safeEqual(m[2] as string, sign(adminPassword, exp));
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export function gateCookie(value: string, days = GATE_DAYS): string {
  return `${GATE_COOKIE}=${value}; Max-Age=${days * 86_400}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}

/** Tiny self-contained pages for the gate (the web app's assets are behind the gate). */
export function gatePage(title: string, body: string, status: "info" | "form" = "info", error?: string): string {
  const form =
    status === "form"
      ? `<form method="post" action="/gate"><label>管理员密码<input type="password" name="password" required autofocus autocomplete="current-password"></label>${
          error ? `<p class="err">${error}</p>` : ""
        }<button type="submit">进入</button></form>`
      : "";
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title><style>body{font-family:system-ui,sans-serif;max-width:26rem;margin:15vh auto;padding:0 1rem;color:#222;background:#fafafa}@media(prefers-color-scheme:dark){body{color:#eee;background:#161616}input{background:#222;color:#eee}}h1{font-size:1.3rem}label{display:block;margin:1rem 0}input{display:block;width:100%;margin-top:.4rem;padding:.5rem;font-size:1rem;box-sizing:border-box}button{padding:.5rem 1.2rem;font-size:1rem}.err{color:#c33}</style></head><body><h1>${title}</h1><p>${body}</p>${form}</body></html>`;
}
