import { existsSync } from "node:fs";
import { commandEnvelope, createRoomRequest, type InviteInfo, type JoinResponse, joinRoomRequest } from "@apr/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import express, { type Request, type Response } from "express";
import type { AgentService } from "../agent/AgentService.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { partySessions, players, rooms } from "../db/schema.ts";
import { INVITE_EXPIRED_ERROR, INVITE_INVALID_ERROR, inviteExpired, inviteExpiry } from "../rooms/invites.ts";
import type { RoomManager } from "../rooms/RoomManager.ts";
import { buildRecap, listParties } from "../rooms/recap.ts";
import { describeError } from "../util/errors.ts";
import { RateLimiter } from "../util/rateLimit.ts";
import { newId, randomToken, safeEqual, sha256 } from "../util/tokens.ts";
import { GATE_COOKIE, gateCookie, gatePage, issueGate, readCookie, verifyGate } from "./gate.ts";

export const MAX_ROOM_MEMBERS = 8;

export interface HttpDeps {
  config: Config;
  db: Db;
  agent: AgentService;
  manager: RoomManager;
}

export function mountRoutes(app: express.Application, { config, db, agent, manager }: HttpDeps) {
  if (config.trustProxy) app.set("trust proxy", 1);
  app.disable("x-powered-by");

  const api = express.Router();
  api.use(express.json({ limit: "16kb" }));

  // Brute-force protection for the admin password and invite tokens.
  const adminLimiter = new RateLimiter(10, 10 * 60_000);
  const joinLimiter = new RateLimiter(30, 60_000);
  const limited = (limiter: RateLimiter, req: Request, res: Response) => {
    if (limiter.take(req.ip ?? "unknown")) return false;
    res.status(429).json({ error: "请求过于频繁，请稍后再试" });
    return true;
  };

  /** The room behind an invite token, and whether the link has expired. */
  const findInvite = async (token: string) => {
    const [room] = await db.select().from(rooms).where(eq(rooms.inviteToken, token));
    return room ? { room, expired: inviteExpired(room.inviteExpiresAt, Date.now()) } : null;
  };

  // Direct entry (see gate.ts): the pass is only handed out and checked for that address.
  const directHost = config.directOrigin ? new URL(config.directOrigin).hostname : null;
  // The Host header, not req.hostname: behind a trusted proxy req.hostname follows X-Forwarded-Host,
  // which the client can set.
  const hostOf = (req: Request) => (req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
  const isDirect = (req: Request) => directHost !== null && hostOf(req) === directHost;
  const hasGate = (req: Request) =>
    verifyGate(config.adminPassword, readCookie(req.headers.cookie, GATE_COOKIE), Date.now());

  api.get("/health", async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ ok: true, ai: agent.enabled, testMode: config.testMode });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  /** Creates a room. Requires the instance admin password; the creator becomes the host. */
  api.post("/rooms", async (req, res) => {
    if (limited(adminLimiter, req, res)) return;
    const body = createRoomRequest.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "请填写房间名和昵称" });
    if (!safeEqual(body.data.adminPassword, config.adminPassword)) {
      return res.status(403).json({ error: "管理员密码不正确" });
    }
    const roomId = newId("room");
    const playerId = newId("p");
    const sessionToken = randomToken();
    await db.transaction(async (tx) => {
      await tx.insert(rooms).values({
        id: roomId,
        name: body.data.roomName,
        inviteToken: randomToken(),
        inviteExpiresAt: inviteExpiry(Date.now(), config.inviteTtlHours),
        hostPlayerId: playerId,
      });
      await tx
        .insert(players)
        .values({ id: playerId, roomId, nickname: body.data.nickname, sessionTokenHash: sha256(sessionToken) });
      await tx.insert(partySessions).values({ id: newId("ses"), roomId, status: "active", scoring: "rank-v1" });
    });
    console.log(`[http] room created ${roomId}`);
    res.json({ roomId, playerId, sessionToken } satisfies JoinResponse);
  });

  /** Lets the join page show the room name. Reveals nothing else. */
  api.get("/invites/:token", async (req, res) => {
    if (limited(joinLimiter, req, res)) return;
    const found = await findInvite(req.params.token);
    if (!found) return res.status(404).json({ error: INVITE_INVALID_ERROR });
    if (found.expired) return res.status(410).json({ error: INVITE_EXPIRED_ERROR });
    res.json({ roomName: found.room.name } satisfies InviteInfo);
  });

  /** Joins with an invite token + nickname. Issues an independent player session token. */
  api.post("/join", async (req, res) => {
    if (limited(joinLimiter, req, res)) return;
    const body = joinRoomRequest.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "请填写昵称" });
    const found = await findInvite(body.data.inviteToken);
    if (!found) return res.status(404).json({ error: INVITE_INVALID_ERROR });
    if (found.expired) return res.status(410).json({ error: INVITE_EXPIRED_ERROR });
    const { room } = found;

    const playerId = newId("p");
    const sessionToken = randomToken();
    const joined = await db.transaction(async (tx) => {
      // Serialises concurrent joins of the same room so the member cap holds.
      await tx.execute(sql`select 1 from ${rooms} where ${rooms.id} = ${room.id} for update`);
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(players)
        .where(and(eq(players.roomId, room.id), isNull(players.removedAt)));
      if ((count?.n ?? 0) >= MAX_ROOM_MEMBERS) return false;
      await tx.insert(players).values({
        id: playerId,
        roomId: room.id,
        nickname: body.data.nickname,
        sessionTokenHash: sha256(sessionToken),
      });
      return true;
    });
    if (!joined) return res.status(409).json({ error: `房间已满（最多 ${MAX_ROOM_MEMBERS} 人）` });
    res.json({ roomId: room.id, playerId, sessionToken } satisfies JoinResponse);
  });

  /** Resolves `Authorization: Bearer <session token>` to a member of the room in the URL. */
  const member = async (req: Request, res: Response): Promise<string | null> => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const [player] = token
      ? await db
          .select({ id: players.id })
          .from(players)
          .where(
            and(
              eq(players.sessionTokenHash, sha256(token)),
              eq(players.roomId, String(req.params.roomId)),
              isNull(players.removedAt),
            ),
          )
      : [];
    if (!player) {
      res.status(401).json({ error: "需要这个房间的有效身份" });
      return null;
    }
    return player.id;
  };

  /** Parties of a room (members only). */
  api.get("/rooms/:roomId/parties", async (req, res) => {
    if (!(await member(req, res))) return;
    res.json({ parties: await listParties(db, String(req.params.roomId)) });
  });

  /** Full recap of one party (members only). Built from records; available whether or not the AI summary exists. */
  api.get("/rooms/:roomId/parties/:sessionId", async (req, res) => {
    if (!(await member(req, res))) return;
    const recap = await buildRecap(db, String(req.params.roomId), String(req.params.sessionId));
    if (!recap) return res.status(404).json({ error: "没有这场派对" });
    res.json(recap);
  });

  /** Instance admin: make a member the host when the host is gone for good. */
  api.post("/rooms/:roomId/host", async (req, res) => {
    if (limited(adminLimiter, req, res)) return;
    if (!safeEqual(String(req.body?.adminPassword ?? ""), config.adminPassword)) {
      return res.status(403).json({ error: "管理员密码不正确" });
    }
    const runtime = await manager.get(String(req.params.roomId));
    if (!runtime) return res.status(404).json({ error: "房间不存在" });
    const ack = await runtime.setHost(String(req.body?.playerId ?? ""));
    res.status(ack.ok ? 200 : 400).json(ack);
  });

  if (config.testMode) mountTestRoutes(api, { db, manager });

  /** For the reverse proxy in front of the direct entry: 204 with a valid pass, 401 without. */
  api.get("/gate/check", (req, res) => {
    res.status(hasGate(req) ? 204 : 401).end();
  });

  api.use((_req, res) => res.status(404).json({ error: "not found" }));
  app.use("/api", api);

  // An invite link opened on the direct entry hands out the pass, then shows the normal join page.
  app.get("/join/:token", async (req, res, next) => {
    if (!isDirect(req)) return next();
    if (limited(joinLimiter, req, res)) return;
    const found = await findInvite(req.params.token);
    if (found && !found.expired) {
      res.setHeader("Set-Cookie", gateCookie(issueGate(config.adminPassword, Date.now())));
      return next();
    }
    if (hasGate(req)) return next();
    res
      .status(found ? 410 : 404)
      .type("html")
      .send(gatePage("无法进入", found ? INVITE_EXPIRED_ERROR : INVITE_INVALID_ERROR));
  });

  // The instance admin can get a pass with the admin password (to create rooms there).
  app.get("/gate", (_req, res) => {
    res.type("html").send(gatePage("NanoParty 直连入口", "请用邀请链接进入；管理员可在此输入密码。", "form"));
  });
  app.post("/gate", express.urlencoded({ extended: false, limit: "4kb" }), (req, res) => {
    if (adminLimiter.take(req.ip ?? "unknown") === false) {
      return res.status(429).type("html").send(gatePage("请稍后再试", "尝试次数过多。"));
    }
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!safeEqual(password, config.adminPassword)) {
      return res
        .status(403)
        .type("html")
        .send(gatePage("NanoParty 直连入口", "请用邀请链接进入；管理员可在此输入密码。", "form", "密码不正确"));
    }
    res.setHeader("Set-Cookie", gateCookie(issueGate(config.adminPassword, Date.now())));
    res.redirect(303, "/");
  });

  // Production: serve the built web app from the same origin (no CORS, one container).
  if (existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
    app.get(/^\/(?!api\/|matchmake\/).*/, (_req, res) => res.sendFile("index.html", { root: config.webDist }));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error("[http] unhandled error:", describeError(err));
    res.status(500).json({ error: "服务器内部错误" });
  });
}

/**
 * Test-only endpoints (TEST_MODE=true): build a room full of test players in one call, act as
 * any of them, let them make plain legal moves, and read the full server state for assertions.
 * They are not mounted at all on a normal instance, so there is nothing to probe in production.
 * Acting still goes through RoomRuntime.handleCommand, i.e. the same permission checks as a client.
 */
function mountTestRoutes(api: express.Router, { db, manager }: { db: Db; manager: RoomManager }) {
  const test = express.Router();

  test.post("/rooms", async (req, res) => {
    const count = Math.min(MAX_ROOM_MEMBERS, Math.max(1, Number(req.body?.players) || 4));
    const names: string[] = Array.isArray(req.body?.names) ? req.body.names : [];
    const roomId = newId("room");
    const seats = Array.from({ length: count }, (_, i) => ({
      playerId: newId("p"),
      nickname: String(names[i] ?? `测试${i + 1}`).slice(0, 20),
      sessionToken: randomToken(),
    }));
    await db.transaction(async (tx) => {
      await tx.insert(rooms).values({
        id: roomId,
        name: String(req.body?.roomName ?? "测试房间").slice(0, 40),
        inviteToken: randomToken(),
        hostPlayerId: (seats[0] as (typeof seats)[0]).playerId,
      });
      for (const [i, s] of seats.entries()) {
        await tx.insert(players).values({
          id: s.playerId,
          roomId,
          nickname: s.nickname,
          sessionTokenHash: sha256(s.sessionToken),
          // Distinct timestamps keep the join order stable.
          createdAt: new Date(Date.now() + i),
        });
      }
      await tx.insert(partySessions).values({ id: newId("ses"), roomId, status: "active", scoring: "rank-v1" });
    });
    res.json({ roomId, seats });
  });

  const withRoom = async (req: Request, res: Response) => {
    const runtime = await manager.get(String(req.params.roomId));
    if (!runtime) res.status(404).json({ error: "room not found" });
    return runtime;
  };

  test.get("/rooms/:roomId/state", async (req, res) => {
    const runtime = await withRoom(req, res);
    if (runtime) res.json(runtime.debugState());
  });

  test.get("/rooms/:roomId/view/:playerId", async (req, res) => {
    const runtime = await withRoom(req, res);
    if (!runtime) return;
    const view = runtime.viewOf(String(req.params.playerId));
    if (!view) return res.status(404).json({ error: "player not found" });
    res.json(view);
  });

  /** Sends a command as the given player. */
  test.post("/rooms/:roomId/act", async (req, res) => {
    const runtime = await withRoom(req, res);
    if (!runtime) return;
    const envelope = commandEnvelope.safeParse({ cmdId: newId("test"), command: req.body?.command });
    if (!envelope.success) return res.status(400).json({ error: "invalid command" });
    res.json(await runtime.handleCommand(String(req.body?.playerId), envelope.data));
  });

  /** One plain legal move for each listed player (default: everyone). */
  test.post("/rooms/:roomId/autoplay", async (req, res) => {
    const runtime = await withRoom(req, res);
    if (!runtime) return;
    const all = runtime.debugState().members.map((m) => m.id);
    const except: string[] = Array.isArray(req.body?.except) ? req.body.except : [];
    const ids: string[] = Array.isArray(req.body?.players) ? req.body.players : all;
    res.json({ moves: await runtime.autoplay(ids.filter((id) => !except.includes(id))) });
  });

  api.use("/test", test);
}
