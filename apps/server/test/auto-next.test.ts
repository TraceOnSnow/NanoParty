/**
 * Auto next round: with it on, a round's results stay up for a few seconds and the game moves on
 * by itself; anyone can keep the screen up, and the last results screen always waits for the host.
 */
import { afterEach, describe, expect, it } from "vitest";
import type { RoomRuntime } from "../src/rooms/RoomRuntime.ts";
import { LIMITS, loadRuntime, makeWorld, seedRoom, sleep, TestClient, type World, waitFor } from "./helpers.ts";

let world: World | undefined;
let runtime: RoomRuntime | undefined;
afterEach(async () => {
  runtime?.dispose();
  await world?.handle.close();
  world = undefined;
  runtime = undefined;
});

/** One countdown second, in milliseconds. */
const SECOND = 20;

/** Three players starting two rounds of 吹牛骰子. */
async function liar() {
  world = await makeWorld(null, LIMITS);
  world.deps.autoNextSecondMs = SECOND;
  const { roomId, seats } = await seedRoom(world, 3, "rank-v1");
  runtime = await loadRuntime(world, roomId);
  const rt = runtime;
  const clients = seats.map((s) => new TestClient(rt, s.playerId));
  const host = clients[0] as TestClient;
  await host.cmd({ type: "startGame", gameId: "liar", config: { rounds: 2, turnSeconds: 0 } });
  /** Plays the round on screen up to its reveal. */
  const toReveal = async () => {
    const turn = () => clients.find((c) => c.playerId === host.game.current) as TestClient;
    const bidder = turn();
    expect(await bidder.act({ type: "bid", quantity: 3, face: 2, step: bidder.game.step })).toMatchObject({ ok: true });
    const opener = turn();
    expect(await opener.act({ type: "open", step: opener.game.step })).toMatchObject({ ok: true });
    expect(host.game.phase).toBe("reveal");
  };
  return { host, guest: clients[1] as TestClient, toReveal };
}

describe("auto next round", { timeout: 60_000 }, () => {
  it("is off unless the host turns it on", async () => {
    const { host, toReveal } = await liar();
    expect(host.view.prefs.autoNext).toBe(0);
    await toReveal();
    expect(host.view.segment?.autoNextAt).toBeNull();
    await sleep(SECOND * 20);
    expect(host.game.phase).toBe("reveal");
  });

  it("moves on from a round's results, and leaves the last one to the host", async () => {
    const { host, guest, toReveal } = await liar();
    expect(await host.cmd({ type: "setPrefs", prefs: { autoNext: 8 } })).toMatchObject({ ok: true });
    await toReveal();
    const at = guest.view.segment?.autoNextAt ?? 0;
    expect(at - (guest.view.serverNow ?? 0)).toBeGreaterThan(SECOND * 4);
    await waitFor(() => host.game.round === 2 && host.game.phase === "bid");
    expect(host.view.segment?.autoNextAt).toBeNull();
    await toReveal();
    expect(host.view.segment?.autoNextAt).toBeNull();
    await sleep(SECOND * 20);
    expect(host.game.phase).toBe("reveal");
  });

  it("stays on the results while anyone asks it to", async () => {
    const { host, guest, toReveal } = await liar();
    await host.cmd({ type: "setPrefs", prefs: { autoNext: 15 } });
    await toReveal();
    expect(host.view.segment?.autoNextAt).not.toBeNull();
    expect(await guest.cmd({ type: "holdAutoNext", segmentId: guest.view.segment?.id ?? "" })).toMatchObject({
      ok: true,
    });
    expect(host.view.segment?.autoNextAt).toBeNull();
    await sleep(SECOND * 30);
    expect(host.game.round).toBe(1);
    // The host still moves on by hand.
    expect(await host.act({ type: "next", step: host.game.step })).toMatchObject({ ok: true });
    expect(host.game.round).toBe(2);
  });

  it("keeps a held screen held when the host changes the wait", async () => {
    const { host, guest, toReveal } = await liar();
    await host.cmd({ type: "setPrefs", prefs: { autoNext: 8 } });
    await toReveal();
    await guest.cmd({ type: "holdAutoNext", segmentId: guest.view.segment?.id ?? "" });
    expect(await host.cmd({ type: "setPrefs", prefs: { autoNext: 15 } })).toMatchObject({ ok: true });
    expect(host.view.segment?.autoNextAt).toBeNull();
    await sleep(SECOND * 30);
    expect(host.game.round).toBe(1);
  });
});
