import type { Ack } from "@apr/shared";
import { useEffect, useState } from "react";

/**
 * How far this device's clock is behind the server's, in ms. Deadlines are server times, so a phone
 * whose clock is a few seconds off would otherwise show the wrong time left.
 */
let clockOffset = 0;
export function syncServerClock(serverNow: number | undefined, receivedAt = Date.now()) {
  if (typeof serverNow === "number" && Number.isFinite(serverNow)) clockOffset = serverNow - receivedAt;
}
/** The current time on the server's clock, as far as this device can tell. */
export const serverNow = () => Date.now() + clockOffset;

/** Seconds left until a server-provided deadline, or null when there is none. */
export function useCountdown(deadlineAt: number | null): number | null {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    if (deadlineAt == null) return;
    setNow(serverNow());
    const t = setInterval(() => setNow(serverNow()), 250);
    return () => clearInterval(t);
  }, [deadlineAt]);
  return deadlineAt == null ? null : Math.max(0, Math.ceil((deadlineAt - now) / 1000));
}

/** Sends actions and keeps the last rejection message for display. */
export function useAct(act: (action: unknown) => Promise<Ack>) {
  const [error, setError] = useState<string | null>(null);
  const send = async (action: object) => {
    const ack = await act(action);
    // "Expired" only means the table moved on while the button was being pressed.
    setError(ack.ok ? null : ack.error === "该操作已过期" ? "慢了一步，这一步已经过去了" : ack.error);
    return ack.ok;
  };
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 3000);
    return () => clearTimeout(t);
  }, [error]);
  return { error, setError, send };
}
