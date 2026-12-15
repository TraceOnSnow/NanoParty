import { z } from "zod";
import { DEFAULT_DATA_DIR, DEFAULT_WEB_DIST } from "./paths.ts";

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());
const int = (def: number) => z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).default(def));

const envSchema = z.object({
  PORT: int(3000),
  HOST: optionalString,
  /** Required to create rooms. The instance admin's credential; never an invite code. */
  ADMIN_PASSWORD: z.string({ error: "必须设置（至少 8 个字符）" }).min(8, "至少 8 个字符"),
  DATABASE_URL: optionalString,
  PGLITE_DIR: optionalString,
  WEB_DIST: optionalString,
  /** Directory of private content packs (JSON) loaded at start-up; see content/privatePack.ts. */
  CONTENT_DIR: optionalString,
  /** Set to "1" when running behind a reverse proxy so client IPs are read from X-Forwarded-For. */
  TRUST_PROXY: optionalString,
  /** Hours an invite link stays valid; rotating the link starts a new period. 0 = never expires. */
  INVITE_TTL_HOURS: int(24),
  /**
   * Optional second public address that reaches this server without the CDN (e.g. for players in
   * regions the CDN routes badly). Requests to it are gated by invite / admin access, see http/gate.ts.
   */
  DIRECT_ORIGIN: z.preprocess(emptyToUndefined, z.url().optional()),
  /**
   * Local / dedicated test environments only: enables /api/test (multi-player test rooms,
   * acting as any player, reading full game state). Never set this on a public instance.
   */
  TEST_MODE: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")),

  // --- AI host (all optional; leave ANTHROPIC_API_KEY empty to run without AI) ---
  ANTHROPIC_API_KEY: optionalString,
  ANTHROPIC_BASE_URL: optionalString,
  /** Google AI Studio key (GEMINI_API_KEY is accepted as an alias). */
  GOOGLE_API_KEY: optionalString,
  GEMINI_API_KEY: optionalString,
  GOOGLE_BASE_URL: optionalString,
  /** Which provider to use; by default whichever key is set (Anthropic first). */
  AI_PROVIDER: z.preprocess(emptyToUndefined, z.enum(["anthropic", "google"]).optional()),
  AI_ENABLED: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("true")),
  /** Development only: use a canned fake model instead of calling an API. */
  AI_MOCK: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("false")),
  AI_MODEL: optionalString,
  /** Optional separate model for the game referee, adaptation and recap (defaults to AI_MODEL). */
  AI_JUDGE_MODEL: optionalString,
  AI_EFFORT: z.preprocess(emptyToUndefined, z.enum(["low", "medium", "high"]).default("low")),
  AI_REFUSAL_FALLBACK: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).default("true")),
  AI_TIMEOUT_MS: int(45_000),
  AI_MAX_CONCURRENCY: int(2),
  AI_ROOM_CALLS_PER_MINUTE: int(6),
  AI_DAILY_CALL_LIMIT: int(300),
  AI_ROOM_DAILY_CALL_LIMIT: int(100),
});

export interface Config {
  port: number;
  host?: string;
  adminPassword: string;
  databaseUrl?: string;
  pgliteDir?: string;
  webDist: string;
  contentDir?: string;
  trustProxy: boolean;
  testMode: boolean;
  /** Hours an invite link stays valid (0 = never). Defaults to 24. */
  inviteTtlHours?: number;
  /** Origin of the gated direct entry, e.g. https://np.example.com. */
  directOrigin?: string;
  ai: {
    provider: "anthropic" | "google";
    apiKey?: string;
    baseUrl?: string;
    mock: boolean;
    model: string;
    judgeModel: string;
    effort: "low" | "medium" | "high";
    refusalFallback: boolean;
    timeoutMs: number;
    maxConcurrency: number;
    roomCallsPerMinute: number;
    dailyCallLimit: number;
    roomDailyCallLimit: number;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`配置无效（参考 .env.example）：\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  const googleKey = e.GOOGLE_API_KEY ?? e.GEMINI_API_KEY;
  const provider = e.AI_PROVIDER ?? (!e.ANTHROPIC_API_KEY && googleKey ? "google" : "anthropic");
  const defaultModel = provider === "google" ? "gemini-3.8-flash" : "claude-opus-5-5";
  const apiKey = provider === "google" ? googleKey : e.ANTHROPIC_API_KEY;
  return {
    port: e.PORT,
    host: e.HOST,
    adminPassword: e.ADMIN_PASSWORD,
    databaseUrl: e.DATABASE_URL,
    pgliteDir: e.DATABASE_URL ? undefined : (e.PGLITE_DIR ?? `${DEFAULT_DATA_DIR}/pglite`),
    webDist: e.WEB_DIST ?? DEFAULT_WEB_DIST,
    contentDir: e.CONTENT_DIR,
    trustProxy: e.TRUST_PROXY === "1" || e.TRUST_PROXY === "true",
    testMode: e.TEST_MODE === "true",
    inviteTtlHours: e.INVITE_TTL_HOURS,
    directOrigin: e.DIRECT_ORIGIN ? new URL(e.DIRECT_ORIGIN).origin : undefined,
    ai: {
      provider,
      apiKey: e.AI_ENABLED === "true" ? apiKey : undefined,
      baseUrl: provider === "google" ? e.GOOGLE_BASE_URL : e.ANTHROPIC_BASE_URL,
      mock: e.AI_ENABLED === "true" && e.AI_MOCK === "true",
      model: e.AI_MODEL ?? defaultModel,
      judgeModel: e.AI_JUDGE_MODEL ?? e.AI_MODEL ?? defaultModel,
      effort: e.AI_EFFORT,
      refusalFallback: e.AI_REFUSAL_FALLBACK === "true",
      timeoutMs: e.AI_TIMEOUT_MS,
      maxConcurrency: e.AI_MAX_CONCURRENCY,
      roomCallsPerMinute: e.AI_ROOM_CALLS_PER_MINUTE,
      dailyCallLimit: e.AI_DAILY_CALL_LIMIT,
      roomDailyCallLimit: e.AI_ROOM_DAILY_CALL_LIMIT,
    },
  };
}
