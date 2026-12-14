import { type Ack, type ChatMessageView, type Command, MSG, type RoomView } from "@apr/shared";
import { Client } from "@colyseus/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import { REALTIME_URL } from "./api.ts";
import { syncServerClock } from "./games/shared.ts";
import { type ConnectionStatus, Keeper } from "./keeper.ts";

export type { ConnectionStatus };

export interface RoomConnection {
  status: ConnectionStatus;
  view: RoomView | null;
  chat: ChatMessageView[];
  /** Sends a formal operation. The server acknowledges every command. */
  command(command: Command): Promise<Ack>;
  /** `askAi` posts the message and asks the AI host to act on it. */
  say(text: string, askAi?: boolean): Promise<Ack>;
}

const OFFLINE: Ack = { ok: false, error: "连接已断开，正在重连…" };

/**
 * Keeps one realtime connection to a room alive (see `Keeper`). Colyseus' own reconnection is
 * not used: identity is the stored session token, so we simply join again.
 */
export function useRoom(roomId: string, sessionToken: string | null): RoomConnection {
  const [status, setStatus] = useState<ConnectionStatus>(sessionToken ? "connecting" : "denied");
  const [view, setView] = useState<RoomView | null>(null);
  const [chat, setChat] = useState<ChatMessageView[]>([]);
  const keeperRef = useRef<Keeper | null>(null);

  useEffect(() => {
    if (!sessionToken) return;
    const keeper = new Keeper({
      async join(dropped) {
        const room = await new Client(REALTIME_URL).joinOrCreate("party", { partyId: roomId, token: sessionToken });
        room.reconnection.enabled = false;
        room.onMessage(MSG.view, (v: RoomView) => {
          syncServerClock(v.serverNow);
          setView(v);
        });
        room.onMessage(MSG.chatHistory, (h: ChatMessageView[]) => setChat(h));
        room.onMessage(MSG.chatMessage, (m: ChatMessageView) =>
          setChat((prev) => (prev.some((p) => p.id === m.id) ? prev : [...prev, m])),
        );
        room.onLeave(dropped);
        return {
          send: (type, payload, done) => room.send(type, payload, done),
          leave: () => void room.leave(),
        };
      },
      status: setStatus,
      // 401 = unknown session, 404 = room gone.
      fatal: (err) => [401, 404].includes((err as { code?: number }).code ?? 0),
    });
    keeperRef.current = keeper;

    // A phone that was locked or switched away: check the connection when it is back.
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : null;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt ??= Date.now();
        return;
      }
      keeper.wake(hiddenAt === null ? 0 : Date.now() - hiddenAt);
      hiddenAt = null;
    };
    const onOnline = () => keeper.wake(Number.POSITIVE_INFINITY);
    const onPageShow = (e: PageTransitionEvent) => e.persisted && keeper.wake(Number.POSITIVE_INFINITY);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onPageShow);
    keeper.start();
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pageshow", onPageShow);
      keeper.stop();
      keeperRef.current = null;
    };
  }, [roomId, sessionToken]);

  const request = useCallback(
    (type: string, payload: unknown): Promise<Ack> =>
      keeperRef.current?.request(type, payload) ?? Promise.resolve(OFFLINE),
    [],
  );

  const command = useCallback(
    (cmd: Command) => request(MSG.command, { cmdId: crypto.randomUUID(), command: cmd }),
    [request],
  );
  const say = useCallback(
    (text: string, askAi = false) => request(MSG.chat, askAi ? { text, askAi: true } : { text }),
    [request],
  );

  return { status, view, chat, command, say };
}
