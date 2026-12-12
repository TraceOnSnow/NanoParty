import { describe, expect, it } from "vitest";
import { as, host, makeCtx, Table } from "../testkit.ts";
import { type ClimbState, columnsToWin, fullBoardWinners, climbGame as game, heightOf, optionsFor } from "./game.ts";

/** A random source that yields the given dice faces in order, then repeats the last one. */
const diceOf = (...faces: number[]) => {
  let i = 0;
  return () => ((faces[Math.min(i++, faces.length - 1)] as number) - 1) / 6 + 0.01;
};
const table = (random: () => number = Math.random, players = ["a", "b", "c"]) =>
  new Table(game, makeCtx(players, [], random), { games: 2 });

describe("climb", () => {
  it("has longer columns towards the middle", () => {
    expect([2, 3, 7, 11, 12].map(heightOf)).toEqual([3, 5, 13, 5, 3]);
  });

  it("offers each distinct pairing once and requires both sums when both fit", () => {
    const t = table();
    expect(optionsFor(t.state, [1, 1, 1, 1])).toEqual([[2, 2]]);
    expect(
      optionsFor(t.state, [1, 2, 3, 4])
        .map((o) => o.join("+"))
        .sort(),
    ).toEqual(["3+7", "4+6", "5+5"]);
  });

  it("limits a turn to three columns and lets the player choose when only one of two fits", () => {
    const t = table();
    const s = t.state as ClimbState;
    s.climbers = { 2: 1, 3: 1 };
    // Pairings 4+7 and 5+6: one free climber, so any one of the four columns, never two.
    expect(
      optionsFor(s, [2, 2, 3, 4])
        .map((o) => o.join("+"))
        .sort(),
    ).toEqual(["4", "5", "6", "7"]);
    s.climbers = { 2: 1, 3: 1, 4: 1 };
    expect(optionsFor(s, [5, 5, 6, 6])).toEqual([]);
  });

  it("banks progress on stop and passes the turn", () => {
    const t = table(diceOf(1, 1, 2, 2));
    const first = t.state.current;
    expect(t.rejects(as(first), { type: "stop" })).toBe(true);
    expect(t.rejects(as("zz"), { type: "roll" })).toBe(true);
    t.do(as(first), { type: "roll" });
    expect(t.state.phase).toBe("move");
    expect(t.rejects(as(first), { type: "roll" })).toBe(true);
    const index = t.state.options.findIndex((o) => o.join() === "3,3");
    t.do(as(first), { type: "move", option: index });
    expect(t.state.climbers).toEqual({ 3: 2 });
    t.do(as(first), { type: "stop" });
    expect(t.state.saved[first]).toEqual({ 3: 2 });
    expect(t.state.current).not.toBe(first);
    expect(t.state.climbers).toEqual({});
  });

  it("loses the turn's climbers on a roll that fits nowhere", () => {
    const t = table(diceOf(6, 6, 6, 6));
    const s = t.state as ClimbState;
    const first = s.current;
    s.saved[first] = { 7: 4 };
    s.climbers = { 2: 1, 3: 2, 7: 6 };
    t.do(as(first), { type: "roll" });
    expect(t.state.last?.kind).toBe("bust");
    expect(t.state.saved[first]).toEqual({ 7: 4 });
    expect(t.state.current).not.toBe(first);
  });

  it("claims a column at the top, blocks it for others, and three columns win", () => {
    const t = table(diceOf(1, 1, 1, 1));
    const s = t.state as ClimbState;
    const first = s.current;
    s.claimed = { 11: first, 12: first };
    s.saved[first] = { 2: 1 };
    t.do(as(first), { type: "roll" });
    t.do(as(first), { type: "move", option: 0 });
    expect(t.state.climbers).toEqual({ 2: 3 });
    t.do(as(first), { type: "stop" });
    expect([t.state.phase, t.state.winners, t.state.claimed[2]]).toEqual(["gameOver", [first], first]);
    expect(t.points(first)).toBe(3);
    expect(t.rejects(as("b"), { type: "next" })).toBe(true);
    t.do(host, { type: "next" });
    expect([t.state.game, t.state.phase, t.state.claimed]).toEqual([2, "decide", {}]);
  });

  it("shows everyone the same table: there is nothing hidden", () => {
    const t = table();
    expect(t.view("a")).toEqual(t.view("b"));
  });
});

describe("climb with six players", () => {
  const six = ["a", "b", "c", "d", "e", "f"];
  /**
   * The deadlock from the 2026-12-09 review: with three columns to win, six players can split the
   * eleven columns 2/2/2/2/2/1. Here a–d hold two columns, e and f one; e is one step from the top
   * of column 12, the last free one, and rolls four 6s.
   */
  const almostFull = (config: Record<string, number> = {}) => {
    const t = new Table(game, makeCtx(six, [], diceOf(6, 6, 6, 6)), { sixColumns: 3, ...config });
    const s = t.state as ClimbState;
    s.claimed = { 2: "a", 3: "a", 4: "b", 5: "b", 6: "c", 7: "c", 8: "d", 9: "d", 10: "e", 11: "f" };
    s.current = "e";
    s.saved.e = { 12: 2 };
    return t;
  };

  it("on a full board no roll fits anywhere (why the game used to hang)", () => {
    const t = almostFull();
    const s = t.state as ClimbState;
    s.claimed[12] = "e";
    for (let n = 0; n < 6 ** 4; n++) {
      const dice = [n % 6, Math.floor(n / 6) % 6, Math.floor(n / 36) % 6, Math.floor(n / 216)].map((d) => d + 1);
      expect(optionsFor(s, dice)).toEqual([]);
    }
  });

  it("ends when the last column is claimed, even though nobody holds three", () => {
    const t = almostFull();
    t.do(as("e"), { type: "roll" });
    t.do(as("e"), { type: "move", option: 0 });
    t.do(as("e"), { type: "stop" });
    // Before the fix play went on to f, and every later roll busted: the game could not end.
    for (let i = 0; i < 12 && t.state.phase !== "gameOver"; i++) t.do(as(t.state.current), { type: "roll" });
    expect(t.state.phase).toBe("gameOver");
    expect([t.state.winners, t.state.endedBy]).toEqual([["a", "b", "c", "d", "e"], "fullBoard"]);
    expect(["a", "b", "c", "d", "e", "f"].map((p) => t.points(p))).toEqual([3, 3, 3, 3, 3, 0]);
  });

  it("plays to two columns by default, so the board can never fill up first", () => {
    const t = new Table(game, makeCtx(six, [], diceOf(6, 6, 6, 6)));
    const s = t.state as ClimbState;
    expect([columnsToWin(s), t.view("a").columnsToWin]).toEqual([2, 2]);
    s.claimed = { 2: "a" };
    s.current = "a";
    s.saved.a = { 12: 2 };
    t.do(as("a"), { type: "roll" });
    t.do(as("a"), { type: "move", option: 0 });
    t.do(as("a"), { type: "stop" });
    expect([t.state.phase, t.state.winners, t.state.endedBy]).toEqual(["gameOver", ["a"], "columns"]);
  });

  it("keeps three columns below six players and in games saved before the setting existed", () => {
    expect(columnsToWin(new Table(game, makeCtx(six.slice(0, 5), []), {}).state as ClimbState)).toBe(3);
    const old = almostFull().state as ClimbState;
    delete old.config.sixColumns;
    expect(columnsToWin(old)).toBe(3);
  });

  it("can instead end a full board with no winner (server constant)", () => {
    const s = almostFull().state as ClimbState;
    s.claimed[12] = "e";
    expect(fullBoardWinners(s, "most")).toEqual(["a", "b", "c", "d", "e"]);
    expect(fullBoardWinners(s, "none")).toEqual([]);
  });
});
