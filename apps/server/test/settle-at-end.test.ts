/**
 * Ending a game from the room bar ("结束并结算") while its final results are on screen.
 *
 * Several games hand out their winner's points only in the host's own last step on that
 * screen (吹牛骰子, 数牌拆拼, 烟花接龙, 探洞寻宝, 撞答案, 心照不宣): the room bar's end skips that
 * step, so the settlement sees no result at all. The second test reproduces it and is skipped
 * until the rule is decided; remove `.skip` together with the fix.
 */
import { afterEach, describe, expect, it } from "vitest";
import { LIMITS, loadRuntime, makeWorld, seedRoom, TestClient, type World } from "./helpers.ts";

let world: World | undefined;
afterEach(async () => {
  await world?.handle.close();
  world = undefined;
});

/** Three players, one round of 吹牛骰子, played up to the reveal of the last round. */
async function lastReveal() {
  world = await makeWorld(null, LIMITS);
  const { roomId, seats } = await seedRoom(world, 3, "rank-v1");
  const runtime = await loadRuntime(world, roomId);
  const clients = seats.map((s) => new TestClient(runtime, s.playerId));
  const host = clients[0] as TestClient;
  await host.cmd({ type: "startGame", gameId: "liar", config: { rounds: 1, turnSeconds: 0 } });
  const turn = () => clients.find((c) => c.playerId === host.game.current) as TestClient;
  const bidder = turn();
  expect(await bidder.act({ type: "bid", quantity: 3, face: 2, step: bidder.game.step })).toMatchObject({ ok: true });
  const opener = turn();
  expect(await opener.act({ type: "open", step: opener.game.step })).toMatchObject({ ok: true });
  expect(host.game.phase).toBe("reveal");
  return host;
}

describe("settling from the final results screen", () => {
  it("credits the winner when the host ends the game from inside it", async () => {
    const host = await lastReveal();
    await host.act({ type: "next", step: host.game.step });
    expect(host.view.settlement?.endedReason).toBe("finished");
    expect(host.view.settlement?.rows.some((r) => r.tenths > 0)).toBe(true);
  });

  // Fails today: every row is 0 and the note says no scoring unit was completed.
  it.skip("credits the winner the same way when the host ends it from the room bar", async () => {
    const host = await lastReveal();
    await host.cmd({ type: "endSegment", segmentId: host.view.segment?.id ?? "", mode: "settle" });
    expect(host.view.settlement?.endedReason).toBe("finished");
    expect(host.view.settlement?.rows.some((r) => r.tenths > 0)).toBe(true);
  });
});
