import { DISH_LIMIT } from "@apr/games";
import { useEffect, useState } from "react";
import { Avatar } from "../../components/Avatar.tsx";
import type { GameProps } from "../registry.tsx";
import { useAct, useCountdown } from "../shared.ts";
import { HostControls, lastRound, useNames } from "../ui.tsx";

interface View {
  game: number;
  totalGames: number;
  step: number;
  phase: "offer" | "respond" | "relay" | "gameOver" | "finished";
  players: string[];
  kinds: string[];
  current: string;
  myHand: string[] | null;
  handCounts: Record<string, number>;
  table: Record<string, Record<string, number>>;
  pass: { claim: string; sender: string; holder: string; seen: string[]; card: string | null } | null;
  last: { card: string; claim: string; sender: string; caller: string; truth: boolean; taker: string } | null;
  loser: string | null;
  lostBy: "four" | "empty" | null;
  deadlineAt: number | null;
}

/** A kind in front of a player: its name and one dot per card, out of the four that lose. */
function Pile({ kind, n, fresh }: { kind: string; n: number; fresh: boolean }) {
  return (
    <span className={`dish-pile${n >= DISH_LIMIT - 1 ? " danger" : ""}${fresh ? " fresh" : ""}`}>
      {kind}
      <span className="dish-dots" role="img" aria-label={`${n} 张`}>
        {Array.from({ length: DISH_LIMIT }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: dots have no identity
          <i key={i} className={i < n ? "on" : ""} />
        ))}
      </span>
    </span>
  );
}

/**
 * One row per player: name, cards in hand, and the dishes face up in front of them with a dot
 * per card out of four. The card on its way sits above the rows with what it is said to be; the
 * one who holds it answers at the bottom, where your own hand is.
 */
export function DishGame({ view, room, paused, act }: GameProps) {
  const v = view as View;
  const name = useNames(room);
  const me = room.me.playerId;
  const { error, send } = useAct(act);
  const go = (action: object) => send({ ...action, step: v.step });
  const [kind, setKind] = useState<string | null>(null);
  const [claim, setClaim] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step is a new decision
  useEffect(() => {
    setKind(null);
    setClaim(null);
    setTarget(null);
  }, [v.step]);

  const live = v.phase === "offer" || v.phase === "respond" || v.phase === "relay";
  const seconds = useCountdown(paused || !live ? null : v.deadlineAt);
  const offering = v.phase === "offer" && v.current === me && !paused;
  const holding = v.pass?.holder === me && !paused;
  const relaying = v.phase === "relay" && holding;
  const choosing = offering || relaying;
  const unseen = v.players.filter((p) => p !== me && !(v.pass?.seen ?? []).includes(p));
  const targets = offering ? v.players.filter((p) => p !== me) : relaying ? unseen : [];
  const hand = v.myHand ?? [];
  const grouped = v.kinds.map((k) => ({ k, n: hand.filter((c) => c === k).length })).filter((g) => g.n > 0);
  const ready = !!claim && !!target && (relaying || !!kind);
  const acting = !live ? null : (v.pass?.holder ?? v.current);
  // The card that was just turned over, until the next one is on its way.
  const shown = v.pass ? null : v.last;

  return (
    <div className="game dish">
      <div className="game-head dish-head">
        {v.totalGames > 1 && (
          <span className="dish-count">
            第 <b>{v.game}</b> 局 / {v.totalGames}
          </span>
        )}
        {seconds != null && <span className={seconds <= 5 ? "tag timer urgent" : "tag timer"}>{seconds}s</span>}
      </div>

      {v.pass && (
        <div className="dish-pass">
          <span className="dish-card back">{v.pass.card ?? ""}</span>
          <span className="dish-claim">
            <small>
              {name(v.pass.sender)} → {name(v.pass.holder)}
            </small>
            「{v.pass.claim}」
          </span>
        </div>
      )}
      {shown && (
        <div className="dish-pass shown">
          <span className="dish-card">{shown.card}</span>
          <span className="dish-claim">
            <small>{name(shown.sender)} 说是</small>「{shown.claim}」
          </span>
          <span className="dish-taker">
            <small>
              {name(shown.caller)} {shown.taker === shown.sender ? "猜对" : "猜错"}
            </small>
            → {name(shown.taker)}
          </span>
        </div>
      )}

      <ul className="dish-rows">
        {v.players.map((p) => {
          const pile = v.kinds.map((k) => [k, v.table[p]?.[k] ?? 0] as const).filter(([, n]) => n > 0);
          const cls = `${p === acting ? "turn" : ""}${p === me ? " mine" : ""}${p === v.loser ? " lost" : ""}`;
          return (
            <li key={p} className={cls}>
              <span className="dish-who">
                <Avatar room={room} id={p} size="s" />
                <span className="dish-name">{name(p)}</span>
                {p === v.loser && <span className="dish-lost">输</span>}
                {v.pass?.seen.includes(p) && p !== v.pass.holder && <span className="dish-seen">看过</span>}
                <span className="dish-hand-count">手里 {v.handCounts[p] ?? 0}</span>
              </span>
              {pile.length > 0 && (
                <span className="dish-piles">
                  {pile.map(([k, n]) => (
                    <Pile key={k} kind={k} n={n} fresh={shown?.taker === p && shown.card === k} />
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      {live && (
        <div className="dish-dock">
          {v.phase === "respond" && holding && (
            <div className="dish-answer">
              <button type="button" className="primary" onClick={() => go({ type: "call", truth: true })}>
                是真的
              </button>
              <button type="button" className="primary" onClick={() => go({ type: "call", truth: false })}>
                在骗人
              </button>
              {unseen.length > 0 && (
                <button type="button" onClick={() => go({ type: "peek" })}>
                  偷看，转给别人
                </button>
              )}
            </div>
          )}
          {hand.length > 0 && (
            <div className="dish-choice">
              <span>{offering ? "递哪张" : "手里"}</span>
              <div className="dish-hand">
                {grouped.map((g) =>
                  offering ? (
                    <button
                      key={g.k}
                      type="button"
                      className={`dish-card${kind === g.k ? " picked" : ""}`}
                      aria-pressed={kind === g.k}
                      onClick={() => setKind(g.k)}
                    >
                      {g.k}
                      <em>{g.n}</em>
                    </button>
                  ) : (
                    <span key={g.k} className="dish-card">
                      {g.k}
                      <em>{g.n}</em>
                    </span>
                  ),
                )}
              </div>
            </div>
          )}
          {choosing && (
            <>
              <div className="dish-choice">
                <span>说是</span>
                <div className="dish-kinds">
                  {v.kinds.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={claim === k ? "primary" : ""}
                      aria-pressed={claim === k}
                      onClick={() => setClaim(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <div className="dish-choice">
                <span>给</span>
                <div className="dish-targets">
                  {targets.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={target === p ? "primary" : ""}
                      aria-pressed={target === p}
                      onClick={() => setTarget(p)}
                    >
                      {name(p)}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          {choosing && (
            <button
              type="button"
              className="primary dish-send"
              disabled={!ready}
              onClick={() => go(offering ? { type: "offer", kind, target, claim } : { type: "relay", target, claim })}
            >
              {target ? `递给 ${name(target)}` : "递出去"}
            </button>
          )}
        </div>
      )}

      <HostControls isHost={room.me.isHost} waitNote={v.phase === "gameOver" ? "等房主继续" : undefined}>
        {v.phase === "gameOver" && (
          <button type="button" className="primary" disabled={paused} onClick={() => go({ type: "next" })}>
            {lastRound(v.game, v.totalGames) ? "回大厅" : "下一局"}
          </button>
        )}
      </HostControls>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
