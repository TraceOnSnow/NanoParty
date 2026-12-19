import { type Ack, CHAT_MAX, type ChatMessageView, type RoomView } from "@apr/shared";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { onChatDraft } from "../chatBus.ts";
import { Avatar } from "./Avatar.tsx";

interface Props {
  view: RoomView;
  chat: ChatMessageView[];
  say(text: string, askAi?: boolean): Promise<Ack>;
}

const AI_LABEL: Record<RoomView["ai"]["state"], string> = {
  idle: "AI 主持在线",
  thinking: "AI 主持处理中…",
  unavailable: "AI 主持不可用",
};

export function ChatPanel({ view, chat, say }: Props) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pinned = useRef(true);

  // Follow new messages only while the reader is already at the bottom.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when a message arrives
  useEffect(() => {
    const list = listRef.current;
    if (list && pinned.current) list.scrollTo({ top: list.scrollHeight });
  }, [chat.length]);

  // A left-panel button may hand over a draft; it never overwrites text the player is typing.
  useEffect(
    () =>
      onChatDraft((draft) => {
        setText((current) => (current.trim() ? current : draft));
        // On phones the chat tab is being opened right now; focus once it is on screen.
        requestAnimationFrame(() => inputRef.current?.focus());
      }),
    [],
  );

  async function send(askAi: boolean) {
    const body = text.trim();
    if (!body) return;
    setText("");
    const ack = await say(body, askAi);
    if (!ack.ok) {
      setError(ack.error);
      setText((current) => current || body);
    } else setError(null);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void send(e.ctrlKey || e.metaKey);
  }

  const aiOn = view.ai.enabled;
  // The send buttons do not take focus from the field. On a phone the tab switcher is hidden while
  // the field has focus; if pressing a button blurred it, the tabs would come back mid-tap, the
  // chat would move up under the finger and the tap would not count. Keeping focus also leaves
  // the keyboard up for the next message.
  const keepFocus = (e: MouseEvent) => e.preventDefault();
  return (
    <div className="chat">
      <div className={`ai-status ${view.ai.state}`}>
        {aiOn ? (view.ai.note ?? AI_LABEL[view.ai.state]) : "AI 主持未启用 · 游戏功能照常可用"}
        {aiOn && view.ai.mock && " · 模拟模型（固定话术，仅供开发试用）"}
      </div>
      <div
        className="chat-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {chat.map((m, i) => (
          <div
            key={m.id}
            className={`msg ${m.sender.kind}${m.sender.kind === "player" && m.sender.playerId === view.me.playerId ? " mine" : ""}`}
          >
            {/* A new party starts here: the chat is kept, the AI host only reads the current party. */}
            {i > 0 && m.sessionId !== chat[i - 1]?.sessionId && (
              <span className="chat-divider">—— 新的一场派对 ——</span>
            )}
            {m.sender.kind === "player" && <Avatar room={view} id={m.sender.playerId} size="s" />}
            {m.sender.kind === "agent" && <span className="avatar s ai">🤖</span>}
            <span className="bubble">
              {m.sender.kind !== "system" && (
                <span className="who">{m.sender.kind === "player" ? m.sender.nickname : "AI"}</span>
              )}
              <span className="text">{m.text}</span>
            </span>
          </div>
        ))}
        {chat.length === 0 && <p className="muted">群聊只是聊天；答题请在游戏区操作。</p>}
      </div>
      {error && <p className="error">{error}</p>}
      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(false);
        }}
      >
        <textarea
          ref={inputRef}
          value={text}
          rows={2}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={CHAT_MAX}
          placeholder="说点什么…（Enter 发送，Shift+Enter 换行）"
        />
        <div className="chat-buttons">
          <button type="submit" onMouseDown={keepFocus}>
            发送
          </button>
          <button
            type="button"
            className="ask-ai"
            disabled={!aiOn}
            onMouseDown={keepFocus}
            title={aiOn ? "发到群里，并让 AI 主持处理（Ctrl+Enter）" : "AI 主持未启用"}
            onClick={() => void send(true)}
          >
            发送并找 AI
          </button>
        </div>
      </form>
    </div>
  );
}
