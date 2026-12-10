import { describe, expect, it } from "vitest";
import { as, host, makeCtx, Table } from "../testkit.ts";
import { liarGame as game, type LiarState, liarCount, liarRaises } from "./game.ts";

function table(dice: Record<string, number[]>, config: Record<string, number> = {}) {
  const t = new Table(game, makeCtx(Object.keys(dice), [], Math.random), config);
  (t.state as LiarState).dice = structuredClone(dice);
  return t;
}
const three = () => table({ a: [1, 2, 3, 4, 5], b: [2, 2, 6, 6, 6], c: [1, 1, 3, 3, 5] });

describe("liar", () => {
  it("orders bids by quantity, then by face with 1 on top, and needs one die per player to open", () => {
    expect(liarRaises(null, 2, 6, 3)).toBe(false);
    expect(liarRaises(null, 3, 2, 3)).toBe(true);
    const prev = { by: "a", quantity: 4, face: 5 };
    expect([
      liarRaises(prev, 4, 4, 3),
      liarRaises(prev, 4, 6, 3),
      liarRaises(prev, 4, 1, 3),
      liarRaises(prev, 5, 2, 3),
    ]).toEqual([false, true, true, true]);
    expect(liarRaises({ by: "a", quantity: 4, face: 1 }, 4, 6, 3)).toBe(false);
  });

  it("counts 1s as anything unless they have been bid on", () => {
    const dice = { a: [1, 2, 3, 4, 5], b: [2, 2, 6, 6, 6], c: [1, 1, 3, 3, 5] };
    expect([liarCount(dice, 2, true), liarCount(dice, 2, false), liarCount(dice, 1, true)]).toEqual([6, 3, 3]);
  });

  it("shows a player only their own dice until the cups are lifted", () => {
    const t = three();
    expect(t.view("a").myDice).toEqual([1, 2, 3, 4, 5]);
    expect(t.view("a").dice).toBeNull();
    expect(t.wire("a")).not.toContain("[2,2,6,6,6]");
    expect(t.wire("a")).not.toContain("[1,1,3,3,5]");
  });

  it("passes the bid round the table and rejects a bid that does not raise", () => {
    const t = three();
    expect(t.rejects(as("a"), { type: "open" })).toBe(true);
    expect(t.rejects(as("b"), { type: "bid", quantity: 3, face: 2 })).toBe(true);
    t.do(as("a"), { type: "bid", quantity: 3, face: 6 });
    expect(t.state.current).toBe("b");
    expect(t.rejects(as("b"), { type: "bid", quantity: 3, face: 4 })).toBe(true);
    expect(t.rejects(as("b"), { type: "bid", quantity: 16, face: 4 })).toBe(true);
    t.do(as("b"), { type: "bid", quantity: 5, face: 6 });
    expect([t.state.bid, t.state.onesWild]).toEqual([{ by: "b", quantity: 5, face: 6 }, true]);
  });

  it("opening a true bid costs the opener the round; a false one costs the bidder", () => {
    const honest = three();
    honest.do(as("a"), { type: "bid", quantity: 6, face: 6 });
    honest.do(as("b"), { type: "open" });
    // Three 6s plus three wild 1s.
    expect(honest.state.result).toMatchObject({ count: 6, loser: "b" });
    expect(honest.view("a").dice?.c).toEqual([1, 1, 3, 3, 5]);

    const lie = three();
    lie.do(as("a"), { type: "bid", quantity: 3, face: 1 });
    lie.do(as("b"), { type: "bid", quantity: 4, face: 6 });
    lie.do(as("c"), { type: "open" });
    // 1s stopped being wild when a bid on them: only three 6s.
    expect(lie.state.result).toMatchObject({ count: 3, loser: "b" });
    lie.do(host, { type: "next" });
    expect([lie.state.round, lie.state.current, lie.state.bid, lie.state.onesWild]).toEqual([2, "b", null, true]);
  });

  it("the fewest losses win after the last round", () => {
    const t = table({ a: [2, 2, 2, 2, 2], b: [3, 3, 3, 3, 3] }, { rounds: 1 });
    t.do(as("a"), { type: "bid", quantity: 9, face: 2 });
    t.do(as("b"), { type: "open" });
    expect(t.state.result?.loser).toBe("a");
    t.do(host, { type: "next" });
    expect([t.finished, t.state.winners]).toEqual([true, ["b"]]);
    expect(t.points("b")).toBe(3);
  });
});

describe("liar late joiners", () => {
  /**
   * Every die shows 6, so a bid on 2s is a lie (the bidder loses) and a bid on 6s is true (the
   * opener loses). a and b each lose one of the first two rounds; c sits down for round 3 of 3,
   * in which b loses again.
   */
  function lateGame(config: Record<string, number> = {}) {
    const players = ["a", "b"];
    const t = new Table(
      game,
      makeCtx(players, [], () => 0.99),
      { rounds: 3, ...config },
    );
    t.do(as("a"), { type: "bid", quantity: 2, face: 2 });
    t.do(as("b"), { type: "open" });
    t.do(host, { type: "next" });
    t.do(as("a"), { type: "bid", quantity: 2, face: 6 });
    t.do(as("b"), { type: "open" });
    players.push("c");
    t.do(host, { type: "next" });
    return t;
  }
  const lastRound = (t: ReturnType<typeof lateGame>) => {
    t.do(as("b"), { type: "bid", quantity: 3, face: 2 });
    t.do(as("c"), { type: "open" });
    t.do(host, { type: "next" });
    return t;
  };

  it("does not let a player who joins for the last round win with no losses", () => {
    const t = lateGame();
    expect(t.state.players).toEqual(["a", "b", "c"]);
    // Before the fix c started at 0 and won alone with a 1, b 2, c 0.
    expect(t.state.losses).toEqual({ a: 1, b: 1, c: 1 });
    lastRound(t);
    expect([t.finished, t.state.winners]).toEqual([true, ["a", "c"]]);
  });

  it("records the starting count so the table can show why a newcomer is not at zero", () => {
    const t = lateGame();
    expect([t.view("a").lateStart, t.view("a").lateJoin]).toEqual([{ c: 1 }, 0]);
    expect(t.view("a").played).toEqual({ a: 3, b: 3, c: 1 });
  });

  it("can rank by losses per round instead: a newcomer with no losses still wins (setting 1)", () => {
    const t = lastRound(lateGame({ lateJoin: 1 }));
    // a 1/3, b 2/3, c 0/1. This option does not stop the case from the review.
    expect([t.state.losses, t.state.winners]).toEqual([{ a: 1, b: 2, c: 0 }, ["c"]]);
  });

  it("per round, the ranking evens out a newcomer who did lose", () => {
    const t = lateGame({ lateJoin: 1 });
    t.do(as("b"), { type: "bid", quantity: 3, face: 6 });
    t.do(as("c"), { type: "open" });
    t.do(host, { type: "next" });
    // a 1/3, b 1/3, c 1/1.
    expect(t.state.winners).toEqual(["a", "b"]);
  });

  it("can make newcomers wait for the next game (setting 2)", () => {
    const t = lateGame({ lateJoin: 2 });
    expect([t.state.players, t.state.losses.c, t.view("c").myDice]).toEqual([["a", "b"], undefined, null]);
    expect(t.wire("c")).not.toContain("[6,6,6,6,6]");
    t.do(as("b"), { type: "bid", quantity: 2, face: 2 });
    expect(t.rejects(as("c"), { type: "open" })).toBe(true);
    t.do(as("a"), { type: "open" });
    t.do(host, { type: "next" });
    expect([t.finished, t.state.winners]).toEqual([true, ["a"]]);
  });

  it("keeps a returning player's own record rather than resetting it", () => {
    const players = ["a", "b", "c"];
    const t = new Table(
      game,
      makeCtx(players, [], () => 0.99),
      { rounds: 5 },
    );
    t.do(as("a"), { type: "bid", quantity: 3, face: 6 });
    t.do(as("b"), { type: "open" });
    players.splice(2, 1);
    t.do(host, { type: "next" });
    expect(t.state.players).toEqual(["a", "b"]);
    t.do(as("b"), { type: "bid", quantity: 2, face: 2 });
    t.do(as("a"), { type: "open" });
    players.push("c");
    t.do(host, { type: "next" });
    expect([t.state.losses, t.state.lateStart]).toEqual([{ a: 0, b: 2, c: 0 }, {}]);
  });
});
