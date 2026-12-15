import { FLIP_TARGET } from "@apr/games";
import { useEffect, useState } from "react";
import { Avatar } from "../../components/Avatar.tsx";
import type { GameProps } from "../registry.tsx";
import { useAct, useCountdown } from "../shared.ts";
import { HostControls, useNames } from "../ui.tsx";

type ActionKind = "onemore" | "flipfour" | "swap" | "steal" | "discard";
type Card =
  | { id: string; kind: "num"; value: number; special?: "zero" | "unlucky" | "lucky" }
  | { id: string; kind: "mod"; minus?: number; half?: true }
  | { id: string; kind: "act"; act: ActionKind };
interface Event {
  kind: "draw" | "bust" | "stay" | "flip7" | "give" | "steal" | "swap" | "discard" | "wipe" | "fizzle";
  by: string;
  target?: string;
  card?: Card;
  other?: Card;
}
interface View {
  round: number;
  step: number;
  phase: "turn" | "assign" | "use" | "roundOver" | "gameOver" | "finished";
  target: number;
  players: string[];
  dealer: string;
  current: string;
  status: Record<string, "active" | "stayed" | "bust">;
  cards: Record<string, Card[]>;
  totals: Record<string, number>;
  preview: Record<string, number>;
  roundScores: Record<string, number> | null;
  flip7: string | null;
  deckLeft: number;
  pending: { by: string; card: Card } | null;
  log: Event[];
  winners: string[];
  deadlineAt: number | null;
}

const ACT_NAME: Record<ActionKind, string> = {
  onemore: "再来一张",
  flipfour: "连翻四张",
  swap: "换",
  steal: "偷",
  discard: "弃",
};
const SPECIAL: Record<string, string> = { zero: "", unlucky: "厄运", lucky: "幸运" };

export const cardLabel = (c: Card) =>
  c.kind === "num"
    ? c.special === "unlucky"
      ? "厄运 7"
      : c.special === "lucky"
        ? "幸运 13"
        : String(c.value)
    : c.kind === "mod"
      ? c.half
        ? "÷2"
        : `−${c.minus}`
      : ACT_NAME[c.act];

function CardFace({ card, mark, onPick }: { card: Card; mark?: string; onPick?: () => void }) {
  const special = card.kind === "num" ? card.special : undefined;
  const cls = `flip-card ${card.kind}${special ? ` ${special}` : ""}${mark ? ` ${mark}` : ""}`;
  const face =
    card.kind === "num" ? (
      <>
        {card.value}
        {special && SPECIAL[special] && <small>{SPECIAL[special]}</small>}
      </>
    ) : (
      cardLabel(card)
    );
  return onPick ? (
    <button type="button" className={cls} onClick={onPick} aria-pressed={mark?.includes("picked")}>
      {face}
    </button>
  ) : (
    <span className={cls}>{face}</span>
  );
}

/** The number cards a player holds more often than allowed: the pair that busted them. */
function repeats(cards: Card[]): Set<string> {
  const numbers = cards.filter((c) => c.kind === "num");
  const lucky = numbers.some((c) => c.special === "lucky");
  const byValue = new Map<number, string[]>();
  for (const c of numbers) byValue.set(c.value, [...(byValue.get(c.value) ?? []), c.id]);
  const out = new Set<string>();
  for (const [value, ids] of byValue)
    if (ids.length > (value === 13 && lucky ? 2 : 1)) for (const id of ids) out.add(id);
  return out;
}

/**
 * One sheet, one row per player: name, this round's points and the total on the first line, the
 * cards in front of them on the second, with an empty place for each number still missing to
 * seven. What happened shows on the cards themselves: the last one to arrive is lifted, the two
 * that busted someone are red. Only moves that leave no card behind get a line of text.
 */
export function FlipoutGame({ view, room, paused, act }: GameProps) {
  const v = view as View;
  const name = useNames(room);
  const me = room.me.playerId;
  const { error, send } = useAct(act);
  const go = (action: object) => send({ ...action, step: v.step });
  const [picks, setPicks] = useState<{ player: string; cardId: string }[]>([]);
  // A new step means a new decision: drop any half-made selection.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on step change only
  useEffect(() => setPicks([]), [v.step]);

  const over = v.phase === "roundOver" || v.phase === "gameOver";
  const live = !over && v.phase !== "finished";
  const seconds = useCountdown(paused || !live ? null : v.deadlineAt);
  const deciding = live && v.pending ? v.pending.by : null;
  const acting = v.phase === "turn" ? v.current : deciding;
  const mine = deciding === me && !paused;
  const pendingAct = v.pending?.card.kind === "act" ? v.pending.card.act : null;
  const need = pendingAct === "swap" ? 2 : 1;
  const inPlay = v.players.filter((p) => v.status[p] !== "bust");
  const myTurn = v.phase === "turn" && v.current === me && !paused;
  const holdsZero = (v.cards[me] ?? []).some((c) => c.kind === "num" && c.special === "zero");

  const last = v.log.at(-1);
  const fresh = new Set(
    last && ["draw", "give", "steal", "swap", "wipe"].includes(last.kind)
      ? [last.card?.id, last.other?.id].filter((id): id is string => Boolean(id))
      : [],
  );
  const aside = (() => {
    if (!last || !live) return null;
    const card = last.card ? cardLabel(last.card) : "";
    switch (last.kind) {
      case "steal":
        return `${name(last.by)} 偷走 ${name(last.target ?? "")} 的 ${card}`;
      case "discard":
        return `${name(last.by)} 弃掉 ${name(last.target ?? "")} 的 ${card}`;
      case "swap":
        return `${name(last.by)} 换了 ${card} 和 ${last.other ? cardLabel(last.other) : ""}`;
      case "wipe":
        return `厄运 7 清掉了 ${name(last.by)} 面前的牌`;
      case "fizzle":
        return `${card} 没有能用的对象，作废`;
      default:
        return null;
    }
  })();

  const canPick = (p: string) => {
    if (v.phase !== "use" || !mine || v.status[p] === "bust") return false;
    return !(pendingAct === "steal" && p === me);
  };
  const toggle = (player: string, cardId: string) =>
    setPicks((now) => {
      if (now.some((x) => x.cardId === cardId)) return now.filter((x) => x.cardId !== cardId);
      const others = now.filter((x) => x.player !== player);
      return [...others, { player, cardId }].slice(-need);
    });
  const targets = [me, ...inPlay.filter((p) => p !== me)].filter((p) => inPlay.includes(p));

  return (
    <div className="game flipout">
      <div className="game-head flip-head">
        <span className="flip-count">
          第 <b>{v.round}</b> 轮
        </span>
        <span className="flip-goal">到 {v.target} 分</span>
        {seconds != null && <span className={seconds <= 5 ? "tag timer urgent" : "tag timer"}>{seconds}s</span>}
      </div>

      <div className="flip-sheet">
        <div className="flip-row flip-cols">
          <span className="flip-who">牌堆 {v.deckLeft}</span>
          <span className="flip-now">这轮</span>
          <span className="flip-total">总分</span>
        </div>
        {v.players.map((p) => {
          const cards = v.cards[p] ?? [];
          const numbers = cards.filter((c) => c.kind === "num");
          const mods = cards.filter((c) => c.kind === "mod");
          const status = v.status[p];
          const red = status === "bust" ? repeats(cards) : new Set<string>();
          const won = v.winners.includes(p);
          const held = deciding === p && p !== me ? v.pending?.card : undefined;
          const tag = won ? "赢" : v.flip7 === p ? `七张 +15` : status === "stayed" ? "停" : null;
          const points = over ? (v.roundScores?.[p] ?? 0) : (v.preview[p] ?? 0);
          const cls = `flip-row${p === acting ? " turn" : ""}${status === "bust" ? " bust" : ""}${
            status === "stayed" ? " stayed" : ""
          }${p === me ? " mine" : ""}${won || v.flip7 === p ? " win" : ""}`;
          const face = (c: Card) => (
            <CardFace
              key={c.id}
              card={c}
              mark={
                [
                  picks.some((x) => x.cardId === c.id) && "picked",
                  red.has(c.id) && "repeat",
                  fresh.has(c.id) && "fresh",
                ]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              onPick={canPick(p) ? () => toggle(p, c.id) : undefined}
            />
          );
          return (
            <div key={p} className={cls}>
              <span className="flip-who">
                <Avatar room={room} id={p} size="s" />
                <span className="flip-name">{name(p)}</span>
                {tag && <span className="flip-tag">{tag}</span>}
              </span>
              <span className="flip-now">{status === "bust" ? "爆" : over ? `+${points}` : points}</span>
              <span className="flip-total">{v.totals[p] ?? 0}</span>
              <span className="flip-hand">
                {numbers.map(face)}
                {Array.from({ length: Math.max(0, FLIP_TARGET - numbers.length) }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: empty places have no identity
                  <span key={i} className="flip-card slot" />
                ))}
                {mods.length > 0 && <span className="flip-gap" />}
                {mods.map(face)}
                {held && <CardFace card={held} mark="held" />}
              </span>
            </div>
          );
        })}
      </div>

      {live && (
        <div className="flip-dock">
          {myTurn && (
            <>
              <button type="button" className="primary hit" onClick={() => go({ type: "hit" })}>
                再翻一张
              </button>
              <button type="button" className="stay" disabled={holdsZero} onClick={() => go({ type: "stay" })}>
                {holdsZero ? "有 0 不能停" : `停，拿 ${v.preview[me] ?? 0} 分`}
              </button>
            </>
          )}
          {mine && v.phase === "assign" && v.pending && (
            <>
              <span className="flip-ask">
                <CardFace card={v.pending.card} /> 给
              </span>
              {targets.map((p) => (
                <button key={p} type="button" onClick={() => go({ type: "give", target: p })}>
                  {p === me ? "自己" : name(p)}
                </button>
              ))}
            </>
          )}
          {mine && v.phase === "use" && v.pending && (
            <>
              <span className="flip-ask">
                <CardFace card={v.pending.card} />
                {need === 2 ? "点两个人的各一张" : pendingAct === "steal" ? "点别人的一张" : "点一张"}
              </span>
              <button
                type="button"
                className="primary"
                disabled={picks.length !== need}
                onClick={() => go({ type: "use", cards: picks })}
              >
                确定
              </button>
            </>
          )}
          {aside && <p className="flip-aside">{aside}</p>}
        </div>
      )}

      <HostControls isHost={room.me.isHost} waitNote={over ? "等房主继续" : undefined}>
        {over && (
          <button type="button" className="primary" disabled={paused} onClick={() => go({ type: "next" })}>
            {v.phase === "gameOver" ? "回大厅" : "下一轮"}
          </button>
        )}
      </HostControls>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
