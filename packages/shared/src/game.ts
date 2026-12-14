/**
 * Game kernel contract.
 *
 * A game is a set of pure, deterministic functions over a JSON-serialisable state.
 * The server runtime owns everything else: identity, permissions at room level,
 * persistence, timers, content supply and score bookkeeping. Game modules never
 * touch the network, the database or an LLM.
 */
import type { z } from "zod";

export type PlayerId = string;

/** A piece of reusable content (question, word pair...). Payload shape is defined per content type. */
export interface ContentItem<P = unknown> {
  id: string;
  version: number;
  type: string;
  theme: string;
  payload: P;
}

/** Everything non-deterministic or external is injected through the context. */
export interface GameContext {
  /** Epoch milliseconds. */
  now: number;
  /** Uniform random in [0, 1). */
  random: () => number;
  /** Current room members who may take part (used for safe-point joining). */
  players: PlayerId[];
  /** Draws the next unused content item for this segment, or null when the pool is exhausted. */
  drawContent: () => ContentItem | null;
  /**
   * Looks at up to `count` unused items WITHOUT using them (for "pick one of these" screens).
   * Calling it again returns different items while the pool lasts, so players can keep refreshing.
   * `viewers` says who gets to see these candidates when their content is a secret
   * (omit or null when everyone may see them); the runtime records it in the candidate history.
   */
  peekContent: (count: number, viewers?: PlayerId[] | null) => ContentItem[];
  /**
   * Candidates already shown in this party for the game's content type (newest first), with what
   * became of them. `seenBy` lists the players who saw an item whose content is a secret
   * (null = it was shown to everyone and holds no secret).
   */
  history: CandidateRecord[];
  /** Marks a previously peeked or offered item as used by this segment. */
  consumeContent: (id: string) => void;
}

export type CandidateStatus = "shown" | "used" | "skipped";

/** One entry of a party's candidate history. */
export interface CandidateRecord {
  item: ContentItem;
  status: CandidateStatus;
  seenBy: PlayerId[] | null;
  /** library = bundled/imported, ai = written by the AI host, player = written by a player. */
  origin: "library" | "ai" | "player";
}

/** Content written by a player during play; the runtime stores it in the library with its origin. */
export interface ContributedContent {
  type: string;
  theme: string;
  payload: unknown;
  authorId: PlayerId;
}

export type Actor = { kind: "player"; playerId: PlayerId; isHost: boolean } | { kind: "system" };

/**
 * A score award. `key` must be unique and stable within one game segment
 * (e.g. "r3:closest:<playerId>"): the ledger ignores a second award with the same key,
 * which makes settlement idempotent across retries and restarts.
 */
export interface ScoreAward {
  playerId: PlayerId;
  points: number;
  reason: string;
  key: string;
}

export type GameResult<S> =
  | { ok: true; state: S; scores?: ScoreAward[]; finished?: boolean; contributed?: ContributedContent[] }
  | { ok: false; error: string };

/** Shelves of the lobby's game picker, in display order. */
export const GAME_CATEGORIES = ["词语联想", "推理竞猜", "投票脑洞", "卡牌", "诈唬拼胆"] as const;
export type GameCategory = (typeof GAME_CATEGORIES)[number];

export interface GameMeta {
  id: string;
  /** Which shelf of the picker the game sits on. Display only. */
  category: GameCategory;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  /** Fixed rule summary shown before starting; works without AI. */
  rulesSummary: string;
  scoringSummary: string;
  /** Content type consumed from the content library, if any. */
  contentType?: string;
  /** Numeric settings the host may change before starting. Keys match the config schema. */
  options?: GameOption[];
  /** Config key (0/1) that turns on a mode needing the referee AI; rejected when no model is configured. */
  aiOption?: string;
  /**
   * Set per server, never by the game: what this server's players call the game, and a short
   * remark shown next to it in the lobby. Display only; rules, records and the AI use `name`.
   */
  alias?: string;
  note?: string;
}

export interface GameOption {
  key: string;
  label: string;
  min: number;
  max: number;
  default: number;
  hint?: string;
}

/**
 * Vote-to-skip support. The runtime owns the voting (who voted, threshold); the game only
 * says what is currently skippable, who is entitled to vote on it, and how to skip it.
 */
export interface SkipSupport<S> {
  /** Stable id of the item that can be skipped right now, or null when nothing can. */
  key(state: S): string | null;
  voters(state: S): PlayerId[];
  /** Skips the current item without awarding anything. */
  apply(state: S, ctx: GameContext): GameResult<S>;
}

/**
 * Work a game hands to its own referee AI (separate from the room's host agent).
 * `input` may contain the game's secrets: it is given to the referee only and is never shown
 * to players, the host agent or the logs.
 */
export interface JudgeTask {
  id: string;
  kind: string;
  input: unknown;
}

/**
 * Referee hooks. The rules stay deterministic: the game says what needs judging, the runtime
 * gets an answer from the model outside the rules, and the game validates and applies it.
 */
export interface JudgeSupport<S> {
  /** The next task to judge (tasks are judged one at a time, in order), or null. */
  next(state: S): JudgeTask | null;
  /** Marks the task as being judged, so players see the difference between queued and in progress. */
  begin?(state: S, taskId: string): S;
  /** Applies the referee's output. Must reject output it does not understand. */
  resolve(state: S, taskId: string, output: unknown, ctx: GameContext): GameResult<S>;
  /** The referee could not answer (model down, timeout, bad output). Never invents a verdict. */
  fail(state: S, taskId: string, ctx: GameContext): GameResult<S>;
}

export interface GameModule<S = unknown, A = unknown, V = unknown, C = unknown> {
  meta: GameMeta;
  configSchema: z.ZodType<C>;
  actionSchema: z.ZodType<A>;
  /** Creates the initial state. May fail (e.g. no content available). */
  setup(config: C, ctx: GameContext): GameResult<S>;
  /**
   * Applies one action. `state` is a private copy and may be mutated and returned.
   * Must validate phase, turn, actor and round binding itself.
   */
  apply(state: S, action: A, actor: Actor, ctx: GameContext): GameResult<S>;
  /** Absolute deadline (epoch ms) of the current phase, or null. The runtime schedules the timer. */
  deadline?(state: S): number | null;
  /** Called by the runtime when the deadline passes. */
  onTimeout?(state: S, ctx: GameContext): GameResult<S>;
  /**
   * True while the game waits on players and `onTimeout` knows how to move on without them. When
   * no timer is running (time limit 0, or a phase that is never timed) the host may stop waiting,
   * which applies `onTimeout` as if the time had run out.
   */
  waiting?(state: S): boolean;
  /** Called when a paused segment is resumed (e.g. after a server restart) to rebase timers. */
  onResume?(state: S, ctx: GameContext): S;
  /** What one player may see. MUST NOT contain other players' secrets or unrevealed answers. */
  view(state: S, viewer: PlayerId): V;
  skip?: SkipSupport<S>;
  /**
   * Accepts candidate content supplied from outside the game (e.g. generated by the AI host)
   * for the players to choose from. The game validates the items and decides whether they apply
   * to the choice in progress or to the next one. `message` is shown to whoever offered them.
   */
  offer?(state: S, items: ContentItem[], ctx: GameContext): GameResult<S> & { message?: string };
  /**
   * True while nobody is in the middle of a formal action (between rounds, choosing a topic).
   * Platform interactions only open at such points. Defaults to false.
   */
  atSafePoint?(state: S): boolean;
  /**
   * The host's own step that moves on from a results screen (a round's, or the game's last one);
   * null anywhere else. The runtime takes it for the host in two cases: when the room's
   * "auto next round" is on and the step does not finish the game, and when the host ends and
   * settles from the room bar on the last results screen, where some games only credit the
   * winner in that step.
   */
  resultsAction?(state: S): A | null;
  judge?: JudgeSupport<S>;
  /**
   * Who does not take part in the placement when the game is settled (e.g. a human puzzle host
   * who never got to solve). Everyone else is ranked by their raw result.
   */
  settlement?(state: S): { exclude: PlayerId[] };
  /** Id of the content item currently on screen, for feedback. */
  currentContentId?(state: S): string | null;
  /** Public, secret-free description of the current situation, used as AI host context. */
  publicSummary(state: S): string;
}

/** Helper that keeps generic inference while erasing types for the registry. */
export function defineGame<S, A, V, C>(module: GameModule<S, A, V, C>): GameModule<S, A, V, C> {
  return module;
}
