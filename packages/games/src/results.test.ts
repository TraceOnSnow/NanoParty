/**
 * `resultsAction`: the host's step off a results screen. The runtime takes it for the host when
 * the room's auto next round is on (only if it does not end the game), and when the host ends and
 * settles from the room bar on the last results screen (only if it does). So every game whose
 * rounds wait for the host must name that step, players must not be able to take it, and the
 * game must end through it.
 */
import type { GameModule } from "@apr/shared";
import { describe, expect, it } from "vitest";
import { botAction } from "./bots.ts";
import { bundledContent, games } from "./index.ts";
import { as, poolCtx, Table } from "./testkit.ts";

/** These end by themselves on the last move; there is no results screen to leave. */
const NO_HOST_STEP = ["platter", "seven"];

/** A small seeded generator, so each run deals the same game. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// biome-ignore lint/suspicious/noExplicitAny: one loop over every game's state type
type AnyGame = GameModule<any, any, any, any>;

/** Short games: two rounds (or games, missions, hands) where the game has such a setting. */
function shortConfig(game: AnyGame) {
  const wanted = { rounds: 2, games: 2, missions: 2, hands: 2, levels: 2, turnSeconds: 0 };
  return Object.fromEntries(
    Object.entries(wanted).filter(([k, v]) => {
      const parsed = game.configSchema.safeParse({ [k]: v });
      return parsed.success && (parsed.data as Record<string, unknown>)[k] === v;
    }),
  );
}

/** Host steps that close a round rather than leave its results (e.g. 撞答案's last call). */
const CLOSING_STEPS = ["settle", "reveal", "advance", "next"];

function play(id: string, game: AnyGame) {
  const players = ["a", "b", "c", "d"];
  const type = game.meta.contentType;
  const pool = type ? bundledContent.filter((c) => c.type === type).map((c) => ({ ...c })) : [];
  const t = new Table(game, poolCtx(players, pool, seeded(7)), shortConfig(game));
  const host = as("a", true);
  let screens = 0;
  let endedBy: string | null = null;
  for (let i = 0; i < 20000 && !t.finished; i++) {
    const mover = players.find((p) => botAction(id, t.view(p), p));
    if (mover) {
      t.do(as(mover, mover === "a"), botAction(id, t.view(mover), mover) as Record<string, unknown>);
      if (t.finished) endedBy = "move";
      continue;
    }
    const step = game.resultsAction?.(t.state);
    if (step) {
      expect(
        game.apply(structuredClone(t.state), step, as("b"), t.ctx).ok,
        `${id}: a player took the host's step`,
      ).toBe(false);
      t.do(host, step);
      screens += 1;
      if (t.finished) endedBy = "results";
      continue;
    }
    // Waiting on someone the bots do not play for: let the clock run out for them.
    const timedOut = game.onTimeout?.(structuredClone(t.state), t.ctx);
    if (timedOut?.ok && timedOut.state.step !== t.state.step) {
      t.timeout();
      if (t.finished) endedBy = "timeout";
      continue;
    }
    const bound = { step: t.state.step, round: (t.state as { round?: number }).round };
    const closing = CLOSING_STEPS.find(
      (type) => game.actionSchema.safeParse({ type, ...bound }).success && t.try(host, { type, ...bound }).ok,
    );
    if (!closing) throw new Error(`${id} is stuck in ${(t.state as { phase?: string }).phase}`);
    t.do(host, { type: closing, ...bound });
    if (t.finished) endedBy = closing;
  }
  return { t, screens, endedBy };
}

describe("the host's step off a results screen", () => {
  it("is named by every game except those that end on their last move", () => {
    const missing = Object.values(games)
      .filter((g) => !g.resultsAction)
      .map((g) => g.meta.id)
      .sort();
    expect(missing).toEqual(NO_HOST_STEP);
  });

  // No test bots play these, so their results screens are set up directly: [more to come, last].
  const forced: Record<string, [Record<string, unknown>, Record<string, unknown>]> = {
    wordgrid: [
      { phase: "gameOver", game: 1 },
      { phase: "gameOver", game: 2 },
    ],
    clover: [
      { phase: "result", queue: ["b"] },
      { phase: "result", queue: [] },
    ],
  };
  for (const [id, screens] of Object.entries(forced)) {
    it(`${id}: is the host's alone, moves on, and ends the game on the last screen`, () => {
      const game = games[id] as AnyGame;
      const t = new Table(game, poolCtx(["a", "b", "c", "d"], [], seeded(7)), shortConfig(game));
      screens.forEach((patch, i) => {
        const state = { ...structuredClone(t.state), ...patch };
        const step = game.resultsAction?.(state);
        expect(step).not.toBeNull();
        expect(game.apply(structuredClone(state), step, as("b"), t.ctx).ok).toBe(false);
        const r = game.apply(structuredClone(state), step, as("a", true), t.ctx);
        expect(r.ok && !!r.finished).toBe(i === 1);
      });
    });
  }

  for (const [id, game] of Object.entries(games)) {
    if (NO_HOST_STEP.includes(id) || id in forced) continue;
    it(`${id}: is the host's alone, and the game ends through it`, () => {
      const { t, screens, endedBy } = play(id, game);
      expect(t.finished, `${id} did not finish`).toBe(true);
      expect(screens).toBeGreaterThan(0);
      expect(endedBy).toBe("results");
    });
  }
});
