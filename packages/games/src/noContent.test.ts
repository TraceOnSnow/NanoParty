import type { GameModule } from "@apr/shared";
import { describe, expect, it } from "vitest";
import { blatherGame } from "./blather/game.ts";
import { soupGame } from "./soup/game.ts";
import { spectrumGame } from "./spectrum/game.ts";
import { splitGame } from "./split/game.ts";
import { makeCtx, Table } from "./testkit.ts";
import { wordHuntGame } from "./wordhunt/game.ts";

// biome-ignore lint/suspicious/noExplicitAny: one loop over several games' state types
const games: [string, GameModule<any, any, any, any>][] = [
  ["soup", soupGame],
  ["spectrum", spectrumGame],
  ["wordhunt", wordHuntGame],
  ["blather", blatherGame],
  ["split", splitGame],
];

describe("an empty library with unlimited rounds", () => {
  for (const [name, game] of games) {
    it(`${name} ends instead of reopening an empty pick forever`, () => {
      const t = new Table(game, makeCtx(["a", "b", "c", "d"], []), { rounds: 0 });
      expect(t.state.phase).toBe("pick");
      t.timeout();
      expect(t.finished).toBe(true);
      expect(t.state.phase).toBe("finished");
    });
  }
});
