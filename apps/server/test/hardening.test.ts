/** Regressions from the 2026-12-09 review: room membership, host-only confirmations, AI cost and failure paths. */
import { createRoomRequest, nicknameSchema } from "@apr/shared";
import { DrizzleQueryError } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentModel } from "../src/agent/model.ts";
import { describeError } from "../src/util/errors.ts";
import { LIMITS, loadRuntime, makeWorld, seedRoom, TestClient, type World, waitFor } from "./helpers.ts";

let world: World | undefined;
afterEach(async () => {
  await world?.handle.close();
  world = undefined;
  vi.restoreAllMocks();
});

async function setup(n: number, host: AgentModel | null = null, judge: AgentModel | null = null) {
  world = await makeWorld(host, LIMITS, judge);
  const { roomId, seats } = await seedRoom(world, n, "rank-v1");
  const runtime = await loadRuntime(world, roomId);
  const clients = seats.map((s) => new TestClient(runtime, s.playerId));
  return { world, roomId, seats, runtime, clients };
}

describe("room membership", () => {
  it("does not let a removed member keep or open a live connection", async () => {
    const { runtime, seats, clients } = await setup(3);
    const [host, , c] = clients as [TestClient, TestClient, TestClient];
    // c authenticated (e.g. a socket in the middle of joining) just before the host removed them.
    const authenticated = await runtime.authenticate(seats[2]?.token);
    expect(authenticated).toBe(c.playerId);
    expect(await host.cmd({ type: "removeMember", playerId: c.playerId })).toEqual({ ok: true });

    let closed = false;
    const late: string[] = [];
    runtime.connect(
      c.playerId,
      (type) => late.push(type),
      () => {
        closed = true;
      },
    );
    await host.cmd({ type: "suggestPrefs", text: "继续" });
    expect(closed).toBe(true);
    expect(late).toEqual([]);
    // Nor may the token bring them back.
    expect(await runtime.authenticate(seats[2]?.token)).toBeNull();
  });
});

describe("host-only confirmations", () => {
  it("hands a pending start-game confirmation to the new host", async () => {
    const { runtime, clients } = await setup(3);
    const [host, b] = clients as [TestClient, TestClient, TestClient];
    expect((await runtime.proposeStartGame("mostlikely", {}, "来一局")).ok).toBe(true);
    const interactionId = host.view.canvas.current?.id ?? "";
    expect(interactionId).not.toBe("");
    expect(await host.cmd({ type: "transferHost", playerId: b.playerId })).toEqual({ ok: true });

    expect(await host.cmd({ type: "respond", interactionId, value: true })).toMatchObject({ ok: false });
    expect(host.view.segment).toBeNull();
    // The request now belongs to the new host, who can approve it.
    expect(b.view.canvas.current?.canRespond).toBe(true);
    expect(await b.cmd({ type: "respond", interactionId, value: true })).toEqual({ ok: true });
    expect(b.view.segment).not.toBeNull();
  });
});

describe("text that the database cannot store", () => {
  it("rejects NUL characters before they reach the room or the database", async () => {
    const { clients } = await setup(3);
    const [host, b] = clients as [TestClient, TestClient, TestClient];
    expect(await b.cmd({ type: "suggestPrefs", text: "a\u0000b" })).toMatchObject({ ok: false });
    expect(host.view.prefs.suggestions).toEqual([]);
    // Preferences still save afterwards (a stored NUL used to make every later save fail).
    expect(await host.cmd({ type: "setPrefs", prefs: { want: "动漫" } })).toEqual({ ok: true });
    expect(await b.runtime.handleChat(b.playerId, "hi\u0000")).toMatchObject({ ok: false });
  });

  it("refuses NUL in nicknames and room names", () => {
    expect(nicknameSchema.safeParse("小明\u0000").success).toBe(false);
    expect(nicknameSchema.safeParse("小明").success).toBe(true);
    expect(createRoomRequest.safeParse({ adminPassword: "x", roomName: "a\u0000", nickname: "b" }).success).toBe(false);
  });

  it("keeps query parameters (raw game state) out of logged error text", () => {
    const err = new DrizzleQueryError("update segments set state = $1", ['{"secret":"答案"}'], new Error("boom"));
    expect(describeError(err)).not.toContain("答案");
    expect(describeError(err)).toContain("DrizzleQueryError");
    expect(describeError(new Error("plain"))).toContain("plain");
  });
});

describe("AI calls", () => {
  it("runs one summary at a time however often the host presses retry", async () => {
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const writer: AgentModel = {
      run: async () => {
        calls++;
        await gate;
        return { text: "总结", inputTokens: 1, outputTokens: 1 };
      },
    };
    const { clients } = await setup(3, null, writer);
    const [host] = clients as [TestClient, TestClient, TestClient];
    expect(await host.cmd({ type: "endSession" })).toEqual({ ok: true });
    const ended = host.view.party.lastEndedSessionId ?? "";
    await waitFor(() => calls === 1);
    await Promise.all(Array.from({ length: 10 }, () => host.cmd({ type: "retrySummary", sessionId: ended })));
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(1);
    release();
  });

  it("does not leave an unhandled rejection when the AI budget check fails", async () => {
    const model: AgentModel = { run: async () => ({ text: "好", inputTokens: 1, outputTokens: 1 }) };
    const { runtime, seats } = await setup(3, model);
    const { agent, handle } = world as World;
    const errors: unknown[] = [];
    const onRejection = (reason: unknown) => errors.push(reason);
    process.on("unhandledRejection", onRejection);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await handle.close();
      world = undefined;
      agent.trigger(runtime, { kind: "recommend", playerId: seats[0]?.playerId ?? "", nickname: "x" });
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      process.off("unhandledRejection", onRejection);
    }
    expect(errors).toEqual([]);
  });
});

describe("absent players in untimed phases", () => {
  it("lets the host stop waiting for an absent picker whose candidates are secret", async () => {
    const { clients } = await setup(4);
    const [host, b] = clients as [TestClient, TestClient, TestClient, TestClient];
    expect(await host.cmd({ type: "startGame", gameId: "wordhunt", config: { rounds: 1, pickSeconds: 0 } })).toEqual({
      ok: true,
    });
    const segmentId = host.view.segment?.id ?? "";
    const phase = () => (host.view.segment?.view as { phase?: string } | undefined)?.phase;
    expect(phase()).toBe("pick");
    expect(host.view.segment?.canStopWaiting).toBe(true);
    expect(b.view.segment?.canStopWaiting).toBe(false);
    expect(await b.cmd({ type: "stopWaiting", segmentId })).toMatchObject({ ok: false });
    expect(await host.cmd({ type: "stopWaiting", segmentId })).toEqual({ ok: true });
    expect(phase()).toBe("ask");
    expect(host.view.segment?.canStopWaiting).toBe(false);
    expect(await host.cmd({ type: "stopWaiting", segmentId })).toMatchObject({ ok: false });
  });

  it("does not offer it while a timer is running", async () => {
    const { clients } = await setup(4);
    const [host] = clients as [TestClient, TestClient, TestClient, TestClient];
    await host.cmd({ type: "startGame", gameId: "wordhunt", config: { rounds: 1, pickSeconds: 60 } });
    expect(host.view.segment?.canStopWaiting).toBe(false);
    expect(await host.cmd({ type: "stopWaiting", segmentId: host.view.segment?.id ?? "" })).toMatchObject({
      ok: false,
    });
  });
});
