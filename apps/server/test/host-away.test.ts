/**
 * A host who drops out (phone locked, battery gone) used to hold up every game that waits for the
 * host. After a few minutes away the room now passes to the next player online.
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

const AWAY_MS = 300;

async function room(n: number) {
  world = await makeWorld(null, LIMITS);
  world.deps.hostAwayMs = AWAY_MS;
  const { roomId, seats } = await seedRoom(world, n, "rank-v1");
  runtime = await loadRuntime(world, roomId);
  const rt = runtime;
  const clients = seats.map((s) => new TestClient(rt, s.playerId));
  return { seats, clients };
}

const hostOf = (c: TestClient) => c.view.members.find((m) => m.isHost)?.id;

describe("when the host drops out", { timeout: 60_000 }, () => {
  it("passes the room to the next player online once the host has been away long enough", async () => {
    const { seats, clients } = await room(4);
    const [host, second, third] = clients as [TestClient, TestClient, TestClient];
    // The next in line is offline too, so the room goes to the one after.
    second.disconnect();
    host.disconnect();
    await sleep(AWAY_MS / 3);
    expect(hostOf(third)).toBe(seats[0]?.playerId);
    await waitFor(() => hostOf(third) === seats[2]?.playerId);
    expect(third.chat.at(-1)?.text).toBe("玩家1 掉线了，玩家3 现在是房主。");
    // The new host can run the room.
    expect(await third.cmd({ type: "startGame", gameId: "liar", config: { rounds: 1, turnSeconds: 0 } })).toMatchObject(
      { ok: true },
    );
  });

  it("keeps the host who comes back in time", async () => {
    const { seats, clients } = await room(3);
    const [host, second] = clients as [TestClient, TestClient];
    host.disconnect();
    await sleep(AWAY_MS / 2);
    const back = new TestClient(runtime as RoomRuntime, seats[0]?.playerId as string);
    await sleep(AWAY_MS * 2);
    expect(hostOf(second)).toBe(seats[0]?.playerId);
    expect(hostOf(back)).toBe(seats[0]?.playerId);
  });

  it("waits while nobody else is online, then passes it to whoever comes", async () => {
    const { seats, clients } = await room(2);
    const [host, second] = clients as [TestClient, TestClient];
    second.disconnect();
    host.disconnect();
    await sleep(AWAY_MS * 2);
    const late = new TestClient(runtime as RoomRuntime, seats[1]?.playerId as string);
    // Away long enough already: the hand-over happens as soon as someone can take it.
    await waitFor(() => hostOf(late) === seats[1]?.playerId);
  });
});
