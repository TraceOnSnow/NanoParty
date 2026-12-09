import type { GameModule } from "@apr/shared";
import { describe, expect, it } from "vitest";
import { blatherGame } from "./blather/game.ts";
import { bluffGame } from "./bluff/game.ts";
import { estimateGame } from "./estimate/game.ts";
import { bundledContent } from "./index.ts";
import { oneClueGame } from "./oneclue/game.ts";
import { percentGame } from "./percent/game.ts";
import { pollMineGame } from "./pollmine/game.ts";
import { quipGame } from "./quip/game.ts";
import { rankingGame } from "./ranking/game.ts";
import { soupGame } from "./soup/game.ts";
import { spectrumGame } from "./spectrum/game.ts";
import { splitGame } from "./split/game.ts";
import { as, poolCtx, Table } from "./testkit.ts";
import { wagerGame } from "./wager/game.ts";
import { wordHuntGame } from "./wordhunt/game.ts";

// biome-ignore lint/suspicious/noExplicitAny: one loop over several games' state types
const games: GameModule<any, any, any, any>[] = [
  soupGame,
  wordHuntGame,
  spectrumGame,
  quipGame,
  bluffGame,
  oneClueGame,
  rankingGame,
  blatherGame,
  splitGame,
  percentGame,
  pollMineGame,
  wagerGame,
  estimateGame,
];

/** Every non-empty leaf of a view, by path. */
function leaves(value: unknown, path = "", out = new Map<string, unknown>()) {
  if (value === null || value === undefined || value === "" || value === false) return out;
  if (typeof value !== "object") return out.set(path, value);
  for (const [k, v] of Object.entries(value)) leaves(v, `${path}.${k}`, out);
  return out;
}
/** Bookkeeping that changes when any game ends. */
const BOOKKEEPING = /^\.(phase|step|endedBecause|unsettled|deadlineAt|round|totalRounds|pick|history)(\.|$)/;

describe("skipping the last round", () => {
  for (const game of games) {
    it(`${game.meta.id} ends without revealing the skipped item`, () => {
      const players = ["a", "b", "c", "d"];
      const pool = bundledContent
        .filter((c) => c.type === game.meta.contentType)
        .slice(0, 6)
        .map((c) => ({ ...c }));
      const t = new Table(
        game,
        poolCtx(players, pool, () => 0.3),
        { rounds: 1 },
      );
      // spectrum chooses its scale with its own actions
      const giver = (t.state as { giver?: string }).giver;
      if (t.state.phase === "pick" && giver) t.do(as(giver), { type: "choose", round: t.state.round, index: 0 });
      expect(game.skip?.key(t.state)).not.toBeNull();
      const before = Object.fromEntries(players.map((p) => [p, leaves(t.view(p))]));
      const summaryBefore = game.publicSummary(t.state);
      const r = game.skip?.apply(structuredClone(t.state), t.ctx);
      if (!r?.ok) throw new Error("skip failed");
      expect(r.state.phase).toBe("finished");
      for (const p of players) {
        const added = [...leaves(game.view(r.state, p))].filter(
          ([path, v]) => !BOOKKEEPING.test(path) && before[p]?.get(path) !== v,
        );
        expect(added, `${game.meta.id} as ${p}`).toEqual([]);
      }
      const summary = game.publicSummary(r.state);
      expect(summary.includes("已揭晓") && !summaryBefore.includes("已揭晓"), summary).toBe(false);
    });
  }
});
