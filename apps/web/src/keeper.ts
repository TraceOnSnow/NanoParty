import { type Ack, MSG } from "@apr/shared";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "denied";

/** One open realtime connection, as far as the keeper needs to know it. */
export interface Link {
  send(type: string, payload: unknown, done: (res: Ack | undefined, err?: Error) => void): void;
  leave(): void;
}

export interface KeeperOptions {
  /** Opens a connection. `dropped` is called if the server or the network closes it later. */
  join(dropped: () => void): Promise<Link>;
  status(status: ConnectionStatus): void;
  /** Errors that retrying cannot fix (unknown session, room gone). */
  fatal(err: unknown): boolean;
}

/** Message the server answers at once, outside the room's command queue. */
export const PING = MSG.ping;
/** Away at least this long and the connection is checked on return. */
export const AWAY_CHECK_MS = 3000;
/** How long a check may take before the connection counts as dead. */
export const PING_TIMEOUT_MS = 3000;
/** A command unanswered for this long gets a check of the connection (and fails if it is dead). */
export const ACK_TIMEOUT_MS = 12_000;

const UNCONFIRMED: Ack = { ok: false, error: "操作未得到确认，请重试" };
const OFFLINE: Ack = { ok: false, error: "连接已断开，正在重连…" };

/**
 * Keeps one connection to a room alive. Identity is the stored session token, so after a drop
 * we simply join again and the server sends a full snapshot.
 *
 * A phone that was locked or switched to another app can come back holding a socket that looks
 * open but is dead: nothing arrives and nothing sent is answered, and no close event ever fires.
 * So on return (`wake`), and whenever a command goes unanswered, the keeper asks the server for a
 * ping; no answer means the socket is dropped and a fresh one is opened.
 */
export class Keeper {
  private link: Link | null = null;
  private closed = false;
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private waiting = false;
  private checking: Promise<boolean> | null = null;

  constructor(private readonly opts: KeeperOptions) {}

  start() {
    void this.connect();
  }

  stop() {
    this.closed = true;
    clearTimeout(this.retry);
    this.link?.leave();
    this.link = null;
  }

  /** Sends a message that the server acknowledges. Never hangs on a dead connection. */
  request(type: string, payload: unknown, timeoutMs = ACK_TIMEOUT_MS): Promise<Ack> {
    const link = this.link;
    if (!link) return Promise.resolve(OFFLINE);
    return new Promise((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout>;
      const watch = () => {
        timer = setTimeout(async () => {
          if (settled) return;
          // Slow is not dead: keep waiting while the connection itself still answers.
          if (type !== PING && this.link === link && (await this.check())) return watch();
          settled = true;
          resolve(UNCONFIRMED);
        }, timeoutMs);
      };
      watch();
      link.send(type, payload, (res, err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(err || !res ? UNCONFIRMED : res);
      });
    });
  }

  /**
   * The page is back: in the foreground after `awayMs`, back on the network, or restored from
   * the back/forward cache (pass Infinity for the last two).
   */
  wake(awayMs: number) {
    if (this.closed) return;
    if (this.waiting) {
      // Sitting out a back-off: try now.
      clearTimeout(this.retry);
      void this.connect();
      return;
    }
    if (this.link && awayMs >= AWAY_CHECK_MS) void this.check();
  }

  /** Whether the connection answers; if it does not, it is replaced. */
  private check(): Promise<boolean> {
    const link = this.link;
    if (!link) return Promise.resolve(false);
    this.checking ??= this.request(PING, {}, PING_TIMEOUT_MS).then((ack) => {
      this.checking = null;
      if (ack.ok) return true;
      if (this.link === link) this.replace(link);
      return false;
    });
    return this.checking;
  }

  private replace(link: Link) {
    this.link = null;
    try {
      link.leave();
    } catch {
      // Already gone.
    }
    this.attempt = 0;
    this.opts.status("reconnecting");
    void this.connect();
  }

  private scheduleRetry() {
    if (this.closed) return;
    this.opts.status("reconnecting");
    this.waiting = true;
    this.retry = setTimeout(() => void this.connect(), Math.min(8000, 500 * 2 ** this.attempt++));
  }

  private async connect() {
    this.waiting = false;
    try {
      let link: Link | null = null;
      const opened = await this.opts.join(() => {
        if (!link || this.link !== link) return;
        this.link = null;
        this.scheduleRetry();
      });
      if (this.closed) return void opened.leave();
      link = opened;
      this.link = opened;
      this.attempt = 0;
      this.opts.status("connected");
    } catch (err) {
      if (this.opts.fatal(err)) return this.opts.status("denied");
      this.scheduleRetry();
    }
  }
}
