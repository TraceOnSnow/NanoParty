import { useEffect, useRef } from "react";
import type { GameProps } from "../registry.tsx";
import { useAct } from "../shared.ts";
import { GameHead, HostControls, lastRound, Progress, roundLabel, TextForm, useNames } from "../ui.tsx";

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

export function ConvergeGame({ view, room, paused, act }: GameProps) {
  const v = view as View;
  const name = useNames(room);
  const me = room.me.playerId;
  const { error, send } = useAct(act);
  const go = (action: object) => send({ ...action, step: v.step });
  const playing = v.players.includes(me);
  const tries = v.history.length;
  const result = v.phase === "result" ? v.results.at(-1) : undefined;
  const limit = v.maxTries > 0 ? ` / 最多 ${v.maxTries} 次` : "";
  // A long game scrolls its own history box; keep the newest tries in sight there.
  const historyRef = useRef<HTMLOListElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll again whenever a try is added
  useEffect(() => {
    const box = historyRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [tries, v.round]);

  return (
    <div className="game converge">
      <GameHead
        label={`${roundLabel(v.round, v.totalRounds, "局")} · 第 ${v.phase === "write" ? tries + 1 : tries} 次${limit}`}
        deadlineAt={v.phase === "write" ? v.deadlineAt : null}
        paused={paused}
      />

      {tries === 0 && v.phase === "write" && (
        <p className="question">没有题目，没有提示。每人随便写一个词，写完一起亮出来。</p>
      )}
      {tries > 0 && (
        <ol className="converge-tries" ref={historyRef}>
          {v.history.map((words, i) => {
            const latest = i === tries - 1;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: tries are only ever appended
              <li key={i} className={latest ? "latest" : "old"}>
                <span className="muted small">第 {i + 1} 次</span>
                <span className="converge-words">
                  {v.players.map((p) => (
                    <span key={p} className={`converge-word${words[p] ? "" : " blank"}${p === me ? " mine" : ""}`}>
                      <em>{name(p)}</em>
                      <strong>{words[p] || "没写"}</strong>
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {v.phase === "write" && (
        <>
          {tries > 0 && <p className="muted">没对上。看着上面这些词，再各写一个新词，想办法写到一起去。</p>}
          {playing ? (
            <>
              <TextForm
                placeholder={tries === 0 ? "随便一个词" : "一个没出现过的词"}
                button={v.myWord ? "改一下" : "写好了"}
                maxLength={12}
                disabled={paused}
                resetKey={`${v.round}:${tries}`}
                onSubmit={(text) => go({ type: "write", text })}
              />
              {v.myWord && (
                <p className="muted">
                  你写的是「<strong>{v.myWord}</strong>」，等其他人写完一起亮出来。
                </p>
              )}
            </>
          ) : (
            <p className="muted">你是这一场开始之后加入的，下一场再一起玩。</p>
          )}
          <Progress ids={v.players} done={v.written} name={name} />
        </>
      )}

      {result && (
        <p className="answer">
          {result.word ? (
            <>
              对上了！第 {result.tries} 次，全桌都写了「<strong>{result.word}</strong>」。
            </>
          ) : (
            `试了 ${result.tries} 次还是没对上，这一局算了。`
          )}
        </p>
      )}
      {v.results.length > 0 && (
        <p className="muted small">
          战绩：
          {v.results.map((r, i) => `第 ${i + 1} 局 ${r.word ? `${r.tries} 次对上「${r.word}」` : "没对上"}`).join("　")}
        </p>
      )}

      <HostControls isHost={room.me.isHost} waitNote={v.phase === "result" ? "等待房主继续…" : undefined}>
        {v.phase === "write" && tries > 0 && (
          <button
            type="button"
            disabled={paused}
            onClick={() => confirm("放弃这一局？大家这一局写的词就不再继续对了。") && go({ type: "giveup" })}
          >
            放弃这一局
          </button>
        )}
        {v.phase === "result" && (
          <>
            <button type="button" className="primary" disabled={paused} onClick={() => go({ type: "next" })}>
              {lastRound(v.round, v.totalRounds) ? "结束并回到大厅" : "再来一局"}
            </button>
            {!lastRound(v.round, v.totalRounds) && (
              <button
                type="button"
                disabled={paused}
                onClick={() => confirm("到此为止，不玩后面的局了？") && go({ type: "end" })}
              >
                到此为止
              </button>
            )}
          </>
        )}
      </HostControls>
      {error && <p className="error">{error}</p>}
    </div>
  );
}
