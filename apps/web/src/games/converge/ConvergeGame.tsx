import { norm } from "@apr/games";
import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import type { GameProps } from "../registry.tsx";
import { useAct, useCountdown } from "../shared.ts";
import { HostControls, lastRound, useNames } from "../ui.tsx";

interface View {
  round: number;
  totalRounds: number;
  maxTries: number;
  step: number;
  phase: "write" | "result" | "finished";
  players: string[];
  history: Record<string, string>[];
  written: string[];
  myWord: string | null;
  results: { tries: number; word: string | null }[];
  deadlineAt: number | null;
}

/**
 * The table is a sheet: one column per player, one row per try, newest at the bottom. The row
 * being written sits right above the names and the field, so every column reads top to bottom as
 * one player's chain of words and the next word lands under the last one.
 */
export function ConvergeGame({ view, room, paused, act }: GameProps) {
  const v = view as View;
  const name = useNames(room);
  const me = room.me.playerId;
  const { error, setError, send } = useAct(act);
  const go = (action: object) => send({ ...action, step: v.step });
  const seconds = useCountdown(paused || v.phase !== "write" ? null : v.deadlineAt);

  const playing = v.players.includes(me);
  const writing = v.phase === "write";
  const tries = v.history.length;
  const result = v.phase === "result" ? v.results.at(-1) : undefined;
  const earlier = result ? v.results.slice(0, -1) : v.results;
  // A phone fits four columns; a bigger table wraps each try onto a second line, seats included.
  const sheet = { "--cols": Math.min(v.players.length, 4), "--cols-wide": v.players.length } as CSSProperties;
  /** Words of four characters and more are set smaller so that they stay on one line where they can. */
  const long = (w: string) => ([...w].length > 3 ? true : undefined);

  const [text, setText] = useState("");
  // Giving up a round takes two taps on the same button instead of a browser dialog.
  const [sure, setSure] = useState(false);
  const typed = norm(text);
  const clash = typed !== "" && v.history.some((row) => Object.values(row).some((w) => norm(w) === typed));
  const unchanged = v.myWord != null && norm(v.myWord) === typed;
  const field = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // A new try starts with an empty field; the newest row and the field come back into sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a try is added or a round starts
  useEffect(() => {
    setText("");
    setSure(false);
    setError(null);
    end.current?.scrollIntoView({ block: "end" });
  }, [tries, v.round, v.phase]);
  // When the keyboard comes up, the newest row would end up behind the field: bring it back.
  useEffect(() => {
    const vv = window.visualViewport;
    const settle = () => document.activeElement === field.current && end.current?.scrollIntoView({ block: "end" });
    vv?.addEventListener("resize", settle);
    return () => vv?.removeEventListener("resize", settle);
  }, []);
  // The word that was already written here shows up, so the first clash is easy to find.
  useEffect(() => {
    if (clash) document.querySelector(".converge-cell.clash")?.scrollIntoView({ block: "nearest" });
  }, [clash]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const word = text.trim();
    if (!word || clash || unchanged) return;
    // Put the keyboard away: the table is what to look at while the others write.
    if (await go({ type: "write", text: word })) field.current?.blur();
  }

  return (
    <div className="game converge" style={sheet}>
      <div className="game-head converge-head">
        <span className="converge-count">
          第 <b>{writing ? tries + 1 : tries}</b> 次{v.maxTries > 0 && <i> / {v.maxTries}</i>}
        </span>
        {v.totalRounds !== 1 && (
          <span className="converge-round">
            第 {v.round} 局{v.totalRounds > 0 && ` / ${v.totalRounds}`}
          </span>
        )}
        {seconds != null && <span className={seconds <= 5 ? "tag timer urgent" : "tag timer"}>{seconds}s</span>}
      </div>

      {tries > 0 && (
        <ol className="converge-tries">
          {v.history.map((words, i) => {
            const last = i === tries - 1;
            const matched = last && result?.word != null;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: tries are only ever appended
              <li key={i} className={last ? "latest" : undefined}>
                <span className="converge-no">{i + 1}</span>
                {matched ? (
                  <strong className="converge-match">{result.word}</strong>
                ) : (
                  <span className="converge-row">
                    {v.players.map((p) => {
                      const w = words[p] ?? "";
                      const shared = w !== "" && v.players.some((q) => q !== p && norm(words[q] ?? "") === norm(w));
                      const cls = [
                        "converge-cell",
                        w === "" && "blank",
                        shared && "shared",
                        p === me && "mine",
                        clash && norm(w) === typed && "clash",
                      ];
                      return (
                        <span key={p} className={cls.filter(Boolean).join(" ")} data-long={long(w)}>
                          {w || "—"}
                        </span>
                      );
                    })}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <div className="converge-dock">
        {writing && (
          <div className="converge-row now">
            {v.players.map((p) => {
              const done = v.written.includes(p);
              const mine = p === me && v.myWord != null;
              return (
                <span
                  key={p}
                  className={`converge-cell ${mine ? "mine" : done ? "down" : "open"}`}
                  role="img"
                  aria-label={`${name(p)}${done ? "写好了" : "还没写"}`}
                  data-long={mine ? long(v.myWord ?? "") : undefined}
                >
                  {mine ? v.myWord : ""}
                </span>
              );
            })}
          </div>
        )}
        {result?.word == null && (
          <div className="converge-row seats" aria-hidden={writing}>
            {v.players.map((p) => (
              <span key={p} className={p === me ? "converge-seat mine" : "converge-seat"}>
                {name(p)}
              </span>
            ))}
          </div>
        )}

        {writing && playing && (
          <form className="answer-row" onSubmit={submit}>
            <input
              ref={field}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onFocus={() => end.current?.scrollIntoView({ block: "end" })}
              maxLength={12}
              placeholder={v.myWord != null ? "" : tries === 0 ? "写一个词" : "再写一个新词"}
              aria-label="你的词"
              aria-invalid={clash}
              enterKeyHint="send"
              autoComplete="off"
              disabled={paused}
            />
            {/* Pressing the button must not take focus from the field first: on a phone the tab
                switcher comes back once the field loses focus, the dock moves up under the finger
                and the tap does not count. A successful write still lets the keyboard go (submit). */}
            <button
              type="submit"
              className="primary"
              disabled={paused || !typed || clash || unchanged}
              onMouseDown={(e) => e.preventDefault()}
            >
              {v.myWord == null ? "写好了" : "改"}
            </button>
          </form>
        )}
        {writing && !playing && <p className="muted">这一场已经开始了，下一场加入。</p>}
        {clash && <p className="error small">「{text.trim()}」这一局出现过了</p>}
        {error && !clash && <p className="error small">{error}</p>}

        {result && (
          <p className="converge-verdict">
            {result.word ? `第 ${result.tries} 次，对上了。` : `${result.tries} 次，没对上。`}
          </p>
        )}
      </div>

      {earlier.length > 0 && (
        <ul className="converge-past">
          {earlier.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: finished rounds are only ever appended
            <li key={i}>
              第 {i + 1} 局　{r.word ? `${r.word}　${r.tries} 次` : "没对上"}
            </li>
          ))}
        </ul>
      )}

      <HostControls isHost={room.me.isHost} waitNote={result ? "等房主继续" : undefined}>
        {writing && tries > 0 && (
          <button
            type="button"
            className="quiet"
            disabled={paused}
            onClick={() => (sure ? go({ type: "giveup" }) : setSure(true))}
            onBlur={() => setSure(false)}
          >
            {sure ? "确定放弃这一局" : "放弃这一局"}
          </button>
        )}
        {result && (
          <button type="button" className="primary" disabled={paused} onClick={() => go({ type: "next" })}>
            {lastRound(v.round, v.totalRounds) ? "回大厅" : "下一局"}
          </button>
        )}
      </HostControls>
      <div ref={end} />
    </div>
  );
}
