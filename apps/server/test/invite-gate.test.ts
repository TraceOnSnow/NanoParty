/**
 * Invite expiry and the gated direct entry, over real HTTP.
 * The direct entry is reached as `localhost`, the normal address as `127.0.0.1` (same server).
 */
import { createServer } from "node:net";
import type { JoinResponse } from "@apr/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type App, startApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { GATE_COOKIE, issueGate } from "../src/http/gate.ts";

const ADMIN = "test-admin-password";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

function config(port: number): Config {
  return {
    port,
    adminPassword: ADMIN,
    databaseUrl: process.env.TEST_DATABASE_URL,
    webDist: "/nonexistent",
    trustProxy: false,
    testMode: false,
    inviteTtlHours: 24,
    directOrigin: `http://localhost:${port}`,
    ai: {
      provider: "anthropic",
      mock: false,
      model: "none",
      judgeModel: "none",
      effort: "low",
      refusalFallback: false,
      timeoutMs: 1000,
      maxConcurrency: 1,
      roomCallsPerMinute: 5,
      dailyCallLimit: 5,
    },
  };
}

let app: App | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  app = null;
});

async function boot() {
  const port = await freePort();
  app = await startApp(config(port), { agentModel: null });
  const main = `http://127.0.0.1:${port}`;
  const direct = `http://localhost:${port}`;
  const created = await fetch(`${main}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ adminPassword: ADMIN, roomName: "周五局", nickname: "房主" }),
  });
  expect(created.status).toBe(200);
  return { main, direct, seat: (await created.json()) as JoinResponse };
}

/** Reads the invite token the way the host's lobby would, through the room view. */
async function inviteOf(main: string, seat: JoinResponse): Promise<string> {
  const { Client } = await import("@colyseus/sdk");
  const room = await new Client(main).joinOrCreate("party", { partyId: seat.roomId, token: seat.sessionToken });
  const view = await new Promise<{ inviteToken?: string; inviteExpiresAt?: number | null }>((resolve) =>
    room.onMessage("*", (type, payload) => {
      if (type === "view") resolve(payload as { inviteToken?: string });
    }),
  );
  await room.leave();
  expect(view.inviteExpiresAt).toBeGreaterThan(Date.now() + 23 * 3_600_000);
  return view.inviteToken as string;
}

const passOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .find((c) => c.startsWith(`${GATE_COOKIE}=`))
    ?.split(";")[0];

describe("invite links", () => {
  it("expire after the configured period", async () => {
    const { main, seat } = await boot();
    const invite = await inviteOf(main, seat);
    expect((await fetch(`${main}/api/invites/${invite}`)).status).toBe(200);

    const later = Date.now() + 25 * 3_600_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    const info = await fetch(`${main}/api/invites/${invite}`);
    expect(info.status).toBe(410);
    expect(((await info.json()) as { error: string }).error).toContain("过期");
    const join = await fetch(`${main}/api/join`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inviteToken: invite, nickname: "迟到" }),
    });
    expect(join.status).toBe(410);
  });
});

describe("direct entry gate", () => {
  it("hands out a pass only for a valid invite or the admin password, and only on the direct entry", async () => {
    const { main, direct, seat } = await boot();
    const invite = await inviteOf(main, seat);
    const check = (cookie?: string) =>
      fetch(`${direct}/api/gate/check`, { headers: cookie ? { cookie } : {} }).then((r) => r.status);

    expect(await check()).toBe(401);
    expect(await check(`${GATE_COOKIE}=123.forged-signature-forged-signature`)).toBe(401);

    // The normal address never sets the cookie.
    expect(passOf(await fetch(`${main}/join/${invite}`))).toBeUndefined();

    // Unknown link on the direct entry: a small page, no pass.
    const bad = await fetch(`${direct}/join/not-a-real-invite`);
    expect(bad.status).toBe(404);
    expect(passOf(bad)).toBeUndefined();
    expect(await bad.text()).toContain("邀请链接无效");

    // A valid link hands out a pass that the proxy check accepts.
    const pass = passOf(await fetch(`${direct}/join/${invite}`));
    expect(pass).toBeDefined();
    expect(await check(pass)).toBe(204);

    // Admin password: wrong is refused, right gives a pass and sends you home.
    const login = (password: string) =>
      fetch(`${direct}/gate`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ password }),
        redirect: "manual",
      });
    const wrong = await login("nope");
    expect(wrong.status).toBe(403);
    expect(passOf(wrong)).toBeUndefined();
    const right = await login(ADMIN);
    expect(right.status).toBe(303);
    expect(await check(passOf(right))).toBe(204);
  });

  it("refuses expired links and expired passes", async () => {
    const { main, direct, seat } = await boot();
    const invite = await inviteOf(main, seat);
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 25 * 3_600_000);
    const expired = await fetch(`${direct}/join/${invite}`);
    expect(expired.status).toBe(410);
    expect(passOf(expired)).toBeUndefined();

    const oldPass = `${GATE_COOKIE}=${issueGate(ADMIN, now - 40 * 86_400_000)}`;
    expect((await fetch(`${direct}/api/gate/check`, { headers: { cookie: oldPass } })).status).toBe(401);
    // A pass signed with another admin password is not accepted either.
    const foreign = `${GATE_COOKIE}=${issueGate("another-password", now)}`;
    expect((await fetch(`${direct}/api/gate/check`, { headers: { cookie: foreign } })).status).toBe(401);
  });
});
