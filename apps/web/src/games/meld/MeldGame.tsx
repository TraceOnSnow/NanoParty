import { MELD_COLORS, MELD_OPENING, type MeldTile, meldFindSets, meldHandValue, meldShape } from "@apr/games";
import { useEffect, useState } from "react";
import { Avatar } from "../../components/Avatar.tsx";
import type { GameProps } from "../registry.tsx";
import { useAct, useCountdown } from "../shared.ts";
import { HostControls, useNames } from "../ui.tsx";

type Event =
  | { kind: "meld"; by: string; count: number; opening: boolean }
  | { kind: "draw"; by: string }
  | { kind: "pass"; by: string };
interface View {
  step: number;
  phase: "play" | "gameOver" | "finished";
  players: string[];
  current: string;
  table: MeldTile[][];
  myHand: MeldTile[] | null;
  counts: Record<string, number>;
  poolLeft: number;
  opened: Record<string, boolean>;
  lastPlayed: string[];
  log: Event[];
  ended: "out" | "stuck" | null;
  winners: string[];
  hands: Record<string, MeldTile[]> | null;
  deadlineAt: number | null;
}

const TONE: Record<string, string> = { 红: "red", 蓝: "blue", 黄: "yellow", 黑: "black", "": "wild" };
const colorRank = (t: MeldTile) => (t.n === 0 ? 9 : MELD_COLORS.indexOf(t.color));
const byColor = (a: MeldTile, b: MeldTile) => colorRank(a) - colorRank(b) || a.n - b.n;
const byNumber = (a: MeldTile, b: MeldTile) => (a.n || 99) - (b.n || 99) || colorRank(a) - colorRank(b);

function Tile(props: { tile: MeldTile; mark?: string; onPick?: () => void }) {
  const { tile } = props;
  const cls = `meld-tile ${TONE[tile.color]}${props.mark ? ` ${props.mark}` : ""}`;
  const face = tile.n === 0 ? "★" : tile.n;
  return props.onPick ? (
    <button
      type="button"
      className={cls}
      onClick={props.onPick}
      aria-label={tile.n === 0 ? "百搭" : `${tile.color}${tile.n}`}
    >
      {face}
    </button>
  ) : (
    <span className={cls}>{face}</span>
  );
}

export function MeldGame({ view, room, paused, act }: GameProps) {
  const v = view as View;
  const name = useNames(room);
  const me = room.me.playerId;
  const { error, setError, send } = useAct(act);
  const live = v.phase === "play";
  const myTurn = live && v.current === me && !paused;
  const opened = v.opened[me] ?? false;

  /** The table as this player is rearranging it, as tile ids; only sent on confirm. */
  const [draft, setDraft] = useState<string[][]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [sort, setSort] = useState<"color" | "number">("color");
  const reset = () => {
    setDraft(v.table.map((set) => set.map((t) => t.id)));
    setPicked([]);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new step is a new table
  useEffect(reset, [v.step]);

  const known = new Map([...v.table.flat(), ...(v.myHand ?? [])].map((t) => [t.id, t]));
  const tilesOf = (ids: string[]) => ids.flatMap((id) => known.get(id) ?? []);
  const onTable = new Set(v.table.flat().map((t) => t.id));
  const sets = myTurn ? draft : v.table.map((set) => set.map((t) => t.id));
  const placed = new Set(sets.flat());
  const hand = (v.myHand ?? []).filter((t) => !myTurn || !placed.has(t.id)).sort(sort === "color" ? byColor : byNumber);
  const shapes = sets.map((ids) => meldShape(tilesOf(ids)));
  const played = sets.flat().filter((id) => !onTable.has(id)).length;
  /** Points in the sets built only from this player's own tiles: what counts towards opening. */
  const ownValue = sets.reduce(
    (sum, ids, i) => sum + (ids.some((id) => onTable.has(id)) ? 0 : (shapes[i]?.value ?? 0)),
    0,
  );
  const blocker = shapes.some((s) => !s)
    ? "有组不成立"
    : played === 0
      ? "还没放自己的牌"
      : !opened && ownValue < MELD_OPENING
        ? `破冰还差 ${MELD_OPENING - ownValue} 点`
        : null;

  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  function move(target: number | "new" | "hand") {
    if (target === "hand" && picked.some((id) => onTable.has(id))) return setError("桌上原有的牌不能收回手里");
    const next = draft.map((set) => set.filter((id) => !picked.includes(id)));
    if (target === "new") next.push([...picked]);
    else if (target !== "hand") next[target] = [...(next[target] ?? []), ...picked];
    setDraft(next.filter((set) => set.length > 0));
    setPicked([]);
  }
  function suggest() {
    const found = meldFindSets(hand);
    if (found.length === 0) return setError("手里没有现成的组");
    setDraft([...draft, ...found.map((set) => set.map((t) => t.id))]);
    setPicked([]);
  }

  const seconds = useCountdown(paused || !live ? null : v.deadlineAt);
  const last = v.log.at(-1);
  /** What the player before did, when it left nothing new on the table. */
  const lastMove = (p: string) =>
    live && last?.by === p && last.kind !== "meld" ? (last.kind === "draw" ? "+1" : "过") : null;
  /** Something on the table differs from how it was at the start of the turn. */
  const busy =
    played > 0 ||
    draft.length !== v.table.length ||
    draft.some((ids, i) => ids.join() !== (v.table[i] ?? []).map((t) => t.id).join());

  return (
    <div className="game meld">
      <div className="game-head meld-head">
        <span className="meld-count">
          牌堆 <b>{v.poolLeft}</b>
        </span>
        {seconds != null && <span className={seconds <= 5 ? "tag timer urgent" : "tag timer"}>{seconds}s</span>}
      </div>

      {live ? (
        <ul className="meld-players">
          {v.players.map((p) => (
            <li key={p} className={`${p === v.current ? "turn" : ""}${p === me ? " mine" : ""}`}>
              <Avatar room={room} id={p} size="s" />
              <span className="meld-name">{name(p)}</span>
              <b>{v.counts[p]}</b>
              {lastMove(p) && <i>{lastMove(p)}</i>}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="meld-end">
          {v.players.map((p) => {
            const left = v.hands?.[p] ?? [];
            const won = v.winners.includes(p);
            return (
              <li key={p} className={won ? "win" : ""}>
                <span className="meld-who">
                  <Avatar room={room} id={p} size="s" />
                  <span className="meld-name">{name(p)}</span>
                  {won && <span className="meld-won">赢</span>}
                  <span className="meld-left">{left.length === 0 ? "出完了" : `剩 ${meldHandValue(left)} 点`}</span>
                </span>
                {left.length > 0 && (
                  <span className="meld-hand">
                    {[...left].sort(byColor).map((t) => (
                      <Tile key={t.id} tile={t} mark="small" />
                    ))}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="meld-table">
        {sets.length === 0 && <span className="muted">桌上还没有牌</span>}
        {sets.map((ids, i) => {
          const shape = shapes[i];
          // A valid set is shown in order; one still being built keeps the order it was put in.
          const shown = shape ? shape.tiles : tilesOf(ids);
          return (
            <div key={ids.join()} className={`meld-set${shape ? "" : " bad"}`}>
              {shown.map((t) => (
                <Tile
                  key={t.id}
                  tile={t}
                  mark={
                    picked.includes(t.id)
                      ? "picked"
                      : (myTurn ? !onTable.has(t.id) : v.lastPlayed.includes(t.id))
                        ? "fresh"
                        : undefined
                  }
                  onPick={myTurn ? () => toggle(t.id) : undefined}
                />
              ))}
              {myTurn && picked.length > 0 && (
                <button type="button" className="meld-drop" onClick={() => move(i)}>
                  放这
                </button>
              )}
            </div>
          );
        })}
      </div>

      {v.myHand && live && (
        <div className="meld-dock">
          <div className="meld-rack">
            <div className="meld-rack-head">
              <span>
                你的牌 <b>{hand.length}</b>
              </span>
              {myTurn && picked.length > 0 && picked.every((id) => placed.has(id) && !onTable.has(id)) && (
                <button type="button" className="quiet" onClick={() => move("hand")}>
                  收回手里
                </button>
              )}
              <button type="button" className="quiet" onClick={() => setSort(sort === "color" ? "number" : "color")}>
                {sort === "color" ? "按数字排" : "按颜色排"}
              </button>
            </div>
            <div className="meld-hand">
              {hand.map((t) => (
                <Tile
                  key={t.id}
                  tile={t}
                  mark={picked.includes(t.id) ? "picked" : undefined}
                  onPick={myTurn ? () => toggle(t.id) : undefined}
                />
              ))}
              {hand.length === 0 && <span className="muted">都摆上去了</span>}
            </div>
          </div>
          {myTurn && (
            <div className="meld-actions">
              {picked.length > 0 && !busy ? (
                // Tiles in hand: what comes next is putting them down, not drawing.
                <>
                  <button type="button" className="primary meld-new" onClick={() => move("new")}>
                    另起一组
                  </button>
                  <button type="button" onClick={() => send({ type: "draw", step: v.step })}>
                    {v.poolLeft > 0 ? "摸一张" : "过"}
                  </button>
                </>
              ) : busy ? (
                <>
                  <button
                    type="button"
                    className="primary"
                    disabled={blocker !== null}
                    onClick={() => send({ type: "meld", sets: draft, step: v.step })}
                  >
                    {blocker ?? `出这 ${played} 张`}
                  </button>
                  {picked.length > 0 && (
                    <button type="button" className="meld-new" onClick={() => move("new")}>
                      另起一组
                    </button>
                  )}
                  <button type="button" onClick={reset}>
                    重来
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="primary" onClick={() => send({ type: "draw", step: v.step })}>
                    {v.poolLeft > 0 ? "摸一张" : "过"}
                  </button>
                  <button type="button" onClick={suggest}>
                    找现成的组
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
      <HostControls isHost={room.me.isHost} waitNote={v.phase === "gameOver" ? "等房主继续" : undefined}>
        {v.phase === "gameOver" && (
          <button
            type="button"
            className="primary"
            disabled={paused}
            onClick={() => send({ type: "next", step: v.step })}
          >
            回大厅
          </button>
        )}
      </HostControls>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
