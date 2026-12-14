/**
 * The connection keeper, with fake sockets and fake timers. What a phone does to a WebSocket
 * when it is locked or sent to the background cannot be reproduced here; the "zombie" link below
 * stands for the case seen on iOS: the socket looks open, nothing it sends is answered, and no
 * close event comes.
 */
import type { Ack } from "@apr/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACK_TIMEOUT_MS, type ConnectionStatus, Keeper, type Link, PING, PING_TIMEOUT_MS } from "../src/keeper.ts";

type Reply = (res: Ack | undefined, err?: Error) => void;

class FakeLink implements Link {
  sent: string[] = [];
  left = false;
  dropped: () => void = () => {};
  /** "alive" answers everything at once; "dead" answers nothing; "slow" answers pings only. */
  constructor(public mode: "alive" | "dead" | "slow" = "alive") {}
  send(type: string, _payload: unknown, done: Reply) {
    this.sent.push(type);
    if (this.mode === "alive" || (this.mode === "slow" && type === PING)) done({ ok: true });
    else if (this.mode === "slow") this.later = () => done({ ok: true });
  }
  later: (() => void) | null = null;
  leave() {
    this.left = true;
  }
}

function setup(...modes: FakeLink["mode"][]) {
  const links: FakeLink[] = [];
  const statuses: ConnectionStatus[] = [];
  const keeper = new Keeper({
    async join(dropped) {
      const link = new FakeLink(modes[links.length] ?? "alive");
      link.dropped = dropped;
      links.push(link);
      return link;
    },
    status: (s) => statuses.push(s),
    fatal: () => false,
  });
  keeper.start();
  return { keeper, links, statuses };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("coming back to the room", () => {
  it("replaces a socket that died while the phone was locked", async () => {
    const { keeper, links, statuses } = setup("dead");
    await vi.advanceTimersByTimeAsync(0);
    expect(links).toHaveLength(1);
    keeper.wake(60_000);
    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS + 10);
    expect(links[0]?.left).toBe(true);
    expect(links).toHaveLength(2);
    expect(statuses.at(-1)).toBe("connected");
  });

  it("keeps a socket that still answers", async () => {
    const { keeper, links } = setup("alive");
    await vi.advanceTimersByTimeAsync(0);
    keeper.wake(60_000);
    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS * 2);
    expect(links[0]?.sent).toEqual([PING]);
    expect(links).toHaveLength(1);
  });

  it("does not check after a glance at another app", async () => {
    const { keeper, links } = setup("dead");
    await vi.advanceTimersByTimeAsync(0);
    keeper.wake(1500);
    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS * 2);
    expect(links[0]?.sent).toEqual([]);
  });

  it("reconnects at once instead of sitting out the back-off", async () => {
    const { keeper, links } = setup("alive", "alive");
    await vi.advanceTimersByTimeAsync(0);
    links[0]?.dropped();
    expect(links).toHaveLength(1);
    keeper.wake(Number.POSITIVE_INFINITY);
    await vi.advanceTimersByTimeAsync(0);
    expect(links).toHaveLength(2);
  });
});

describe("a command on a dead socket", () => {
  it("fails instead of hanging, and the socket is replaced", async () => {
    const { keeper, links } = setup("dead");
    await vi.advanceTimersByTimeAsync(0);
    let ack: Ack | undefined;
    void keeper.request("cmd", {}).then((a) => {
      ack = a;
    });
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + PING_TIMEOUT_MS + 10);
    expect(ack).toEqual({ ok: false, error: "操作未得到确认，请重试" });
    expect(links).toHaveLength(2);
  });

  it("is still waited for when the socket is alive but the server is slow", async () => {
    const { keeper, links } = setup("slow");
    await vi.advanceTimersByTimeAsync(0);
    let ack: Ack | undefined;
    void keeper.request("cmd", {}).then((a) => {
      ack = a;
    });
    await vi.advanceTimersByTimeAsync(ACK_TIMEOUT_MS + PING_TIMEOUT_MS + 10);
    expect(ack).toBeUndefined();
    links[0]?.later?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(ack).toEqual({ ok: true });
    expect(links).toHaveLength(1);
  });
});
