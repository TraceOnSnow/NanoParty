/**
 * 「不约而同」— cooperative. No topic and no hints: everyone writes one word at the same time.
 * The words are shown, and everyone writes again, trying to land on the same word. The fewer
 * tries it takes for the whole table to write the same thing, the better.
 * Pure rules; no content, no AI. Rule spec: docs/games/converge.md
 */
import { defineGame, type GameContext, type GameResult, type PlayerId, type ScoreAward } from "@apr/shared";
import { z } from "zod";
import { norm, roundsOption, secondsOption, timer } from "../util.ts";

const MIN_PLAYERS = 2;
const MAX_PLAYERS = 8;
export const CONVERGE_MAX_LENGTH = 12;

const configSchema = z.object({
  rounds: z.number().int().min(0).max(30).default(3),
  maxTries: z.number().int().min(0).max(30).default(10),
  writeSeconds: z.number().int().min(0).max(600).default(0),
});
type Config = z.infer<typeof configSchema>;

const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("write"), text: z.string().max(40), step: z.number().int() }),
  z.object({ type: z.literal("giveup"), step: z.number().int() }),
  z.object({ type: z.literal("next"), step: z.number().int() }),
  z.object({ type: z.literal("end"), step: z.number().int() }),
]);
type Action = z.infer<typeof actionSchema>;

/** One finished try: what each player wrote ("" when they wrote nothing in time). */
export type ConvergeTry = Record<PlayerId, string>;
export interface ConvergeResult {
  tries: number;
  word: string | null;
}

export interface ConvergeState {
  config: Config;
  step: number;
  round: number;
  phase: "write" | "result" | "finished";
  players: PlayerId[];
  /** Finished tries of the current round, oldest first. */
  history: ConvergeTry[];
  /** Words handed in for the try being written; hidden until everyone has written. */
  pending: Record<PlayerId, string>;
  /** How each finished round went. */
  results: ConvergeResult[];
  deadlineAt: number | null;
}

export interface ConvergeView {
  round: number;
  totalRounds: number;
  maxTries: number;
  step: number;
  phase: ConvergeState["phase"];
  players: PlayerId[];
  history: ConvergeTry[];
  written: PlayerId[];
  myWord: string | null;
  results: ConvergeResult[];
  deadlineAt: number | null;
}

/** Points for the whole table when it lands on one word in this many tries. */
export const convergePoints = (tries: number) => (tries <= 3 ? 3 : tries <= 6 ? 2 : 1);

/** Closes the try being written: a match or the try limit ends the round, otherwise write again. */
function reveal(state: ConvergeState, ctx: GameContext): GameResult<ConvergeState> {
  const words = Object.fromEntries(state.players.map((p) => [p, state.pending[p] ?? ""]));
  state.history.push(words);
  state.pending = {};
  state.step += 1;
  const tries = state.history.length;
  const first = norm(words[state.players[0] as PlayerId] ?? "");
  const same = first !== "" && state.players.every((p) => norm(words[p] ?? "") === first);
  const scores: ScoreAward[] = [];
  if (same) {
    state.results.push({ tries, word: words[state.players[0] as PlayerId] ?? "" });
    for (const p of state.players) {
      scores.push({
        playerId: p,
        points: convergePoints(tries),
        reason: `第 ${tries} 次写出了同一个词`,
        key: `r${state.round}:${p}`,
      });
    }
  } else if (state.config.maxTries > 0 && tries >= state.config.maxTries) {
    state.results.push({ tries, word: null });
  } else {
    state.deadlineAt = timer(state.config.writeSeconds, ctx);
    return { ok: true, state };
  }
  state.phase = "result";
  state.deadlineAt = null;
  return { ok: true, state, scores };
}

const countOk = (n: number) => n >= MIN_PLAYERS && n <= MAX_PLAYERS;

export const convergeGame = defineGame<ConvergeState, Action, ConvergeView, Config>({
  meta: {
    id: "converge",
    category: "词语联想",
    name: "不约而同",
    description:
      "没有题目，没有提示。所有人同时各写一个词，亮出来；再同时各写一个，想办法往一起凑。看要几次才能全桌写出同一个词。",
    minPlayers: MIN_PLAYERS,
    maxPlayers: MAX_PLAYERS,
    rulesSummary:
      "合作游戏。每一局从零开始：所有人同时各写一个词，写完一起亮出来。只要不是全桌一样，就再来一次——看着刚才亮出来的这些词，每人再写一个新词，想办法写到一起去。这一局里出现过的词（不管谁写的）不能再写。写的时候不许商量、不许暗示。全桌写出同一个词，这一局成功；用的次数越少越好。超过次数上限还没对上，这一局失败。",
    scoringSummary: "全桌对上时每人得分：3 次以内 +3，4–6 次 +2，7 次以上 +1。没对上不得分。",
    options: [
      roundsOption(3, "局数"),
      { key: "maxTries", label: "每局最多几次", min: 0, max: 30, default: 10, hint: "0 = 不限" },
      secondsOption("writeSeconds", "每次时限", 0),
    ],
  },
  configSchema,
  actionSchema,

  setup(config, ctx) {
    if (!countOk(ctx.players.length)) return { ok: false, error: `需要 ${MIN_PLAYERS}–${MAX_PLAYERS} 名玩家` };
    const state: ConvergeState = {
      config,
      step: 1,
      round: 1,
      phase: "write",
      players: [...ctx.players],
      history: [],
      pending: {},
      results: [],
      deadlineAt: timer(config.writeSeconds, ctx),
    };
    return { ok: true, state };
  },

  apply(state, action, actor, ctx) {
    if (actor.kind !== "player") return { ok: false, error: "无效的操作来源" };
    if (state.phase === "finished") return { ok: false, error: "游戏已结束" };
    if (action.step !== state.step) return { ok: false, error: "该操作已过期" };
    const me = actor.playerId;
    switch (action.type) {
      case "write": {
        if (state.phase !== "write") return { ok: false, error: "现在不是写词的时候" };
        if (!state.players.includes(me)) return { ok: false, error: "你不在这一局里，下一场再加入" };
        const text = action.text.trim();
        const key = norm(text);
        if (key === "") return { ok: false, error: "写一个词" };
        if ([...text].length > CONVERGE_MAX_LENGTH) return { ok: false, error: `最多 ${CONVERGE_MAX_LENGTH} 个字` };
        if (state.history.some((words) => Object.values(words).some((w) => norm(w) === key)))
          return { ok: false, error: "这个词这一局已经出现过了，换一个" };
        state.pending[me] = text;
        // The step only moves when the try is revealed, so a player can still change their word.
        if (state.players.every((p) => state.pending[p] !== undefined)) return reveal(state, ctx);
        return { ok: true, state };
      }
      case "giveup": {
        if (!actor.isHost) return { ok: false, error: "只有房主可以放弃这一局" };
        if (state.phase !== "write") return { ok: false, error: "这一局已经结束" };
        state.results.push({ tries: state.history.length, word: null });
        state.pending = {};
        state.phase = "result";
        state.step += 1;
        state.deadlineAt = null;
        return { ok: true, state };
      }
      case "next":
      case "end": {
        if (!actor.isHost) return { ok: false, error: "只有房主可以继续" };
        if (state.phase !== "result") return { ok: false, error: "这一局还没结束" };
        state.step += 1;
        const last = state.config.rounds > 0 && state.round >= state.config.rounds;
        if (action.type === "end" || last) {
          state.phase = "finished";
          return { ok: true, state, finished: true };
        }
        state.round += 1;
        state.history = [];
        state.phase = "write";
        state.deadlineAt = timer(state.config.writeSeconds, ctx);
        return { ok: true, state };
      }
    }
  },

  atSafePoint: (state) => state.phase === "result",
  deadline: (state) => (state.phase === "write" ? state.deadlineAt : null),
  // Out of time: whoever has not written shows a blank, which cannot match.
  onTimeout(state, ctx) {
    if (state.phase !== "write") return { ok: true, state };
    return reveal(state, ctx);
  },
  onResume(state, ctx) {
    if (state.phase === "write") state.deadlineAt = timer(state.config.writeSeconds, ctx);
    return state;
  },

  view(state, viewer) {
    return {
      round: state.round,
      totalRounds: state.config.rounds,
      maxTries: state.config.maxTries,
      step: state.step,
      phase: state.phase,
      players: state.players,
      history: state.history,
      written: state.players.filter((p) => state.pending[p] !== undefined),
      myWord: state.pending[viewer] ?? null,
      results: state.results,
      deadlineAt: state.deadlineAt,
    };
  },

  publicSummary(state) {
    const last = state.history.at(-1);
    const shown = last ? `上一次亮出的词：${state.players.map((p) => last[p] || "（没写）").join("、")}` : "还没亮过词";
    return `不约而同，第 ${state.round} 局，阶段：${state.phase}，已经试了 ${state.history.length} 次，${shown}（正在写的词不公开）`;
  },
});
