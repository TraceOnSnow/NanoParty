/**
 * `closingAction`: the host's own step on a game's final results screen. The room bar's
 * "结束并结算" takes it on the host's behalf, so it must exist exactly there — never between
 * rounds, where it would end the game early — and it must finish the game.
 */
import { describe, expect, it } from "vitest";
import { botAction } from "./bots.ts";
import { bundledContent, games } from "./index.ts";
import { as, poolCtx, Table } from "./testkit.ts";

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

const CASES: Record<string, Record<string, number>> = {
  liar: { rounds: 2, turnSeconds: 0 },
  meld: { turnSeconds: 0 },
  fireworks: { turnSeconds: 0 },
  delve: { rounds: 2 },
  echo: { rounds: 2 },
  sync: {},
};

describe("closing a game from its final results screen", () => {
  it("is defined for the games that score in that step, and only those", () => {
    const defined = Object.values(games)
      .filter((g) => g.closingAction)
      .map((g) => g.meta.id)
      .sort();
    expect(defined).toEqual(Object.keys(CASES).sort());
  });

  for (const [id, config] of Object.entries(CASES)) {
    it(`${id}: only on the last results screen, and it finishes the game`, () => {
      const game = games[id];
      if (!game?.closingAction) throw new Error(`${id} has no closingAction`);
      const players = ["a", "b", "c"];
      const type = game.meta.contentType;
      const pool = type ? bundledContent.filter((c) => c.type === type).map((c) => ({ ...c })) : [];
      const t = new Table(game, poolCtx(players, pool, seeded(7)), config);
      let between = 0;
      for (let i = 0; i < 5000 && !game.closingAction(t.state); i++) {
        const mover = players.find((p) => botAction(id, t.view(p), p));
        if (mover) {
          t.do(as(mover, mover === "a"), botAction(id, t.view(mover), mover) as Record<string, unknown>);
          continue;
        }
        // Nobody has a move: the host closes a round (撞答案's last call) or goes on to the next.
        const hostStep = ["settle", "next"].find(
          (type) =>
            game.actionSchema.safeParse({ type, step: t.state.step }).success && t.try(as("a", true), { type }).ok,
        );
        if (!hostStep) throw new Error(`${id} is stuck in ${(t.state as { phase?: string }).phase}`);
        t.do(as("a", true), { type: hostStep });
        expect(t.finished, "the host's step between rounds must not end the game").toBe(false);
        if (hostStep === "next") between += 1;
      }
      const closing = game.closingAction(t.state);
      expect(closing).not.toBeNull();
      if ("rounds" in config) expect(between).toBeGreaterThan(0);
      expect(game.apply(structuredClone(t.state), closing, as("b"), t.ctx).ok, "players cannot take it").toBe(false);
      const r = game.apply(structuredClone(t.state), closing, as("a", true), t.ctx);
      expect(r.ok && r.finished).toBe(true);
    });
  }
});
