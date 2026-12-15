import { eq, gte, sql } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { aiCalls } from "../db/schema.ts";

export interface DailyLimits {
  /** Calls per UTC day for the whole instance. */
  dailyCallLimit: number;
  /** Calls per UTC day for one room; unset means only the instance limit applies. */
  roomDailyCallLimit?: number;
}

/**
 * True once today's calls reach the instance limit or this room's own share,
 * so one room cannot use up the AI for every other room.
 */
export async function overDailyBudget(db: Db, roomId: string, limits: DailyLimits): Promise<boolean> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      room: sql<number>`(count(*) filter (where ${eq(aiCalls.roomId, roomId)}))::int`,
    })
    .from(aiCalls)
    .where(gte(aiCalls.createdAt, since));
  if ((row?.total ?? 0) >= limits.dailyCallLimit) return true;
  return limits.roomDailyCallLimit !== undefined && (row?.room ?? 0) >= limits.roomDailyCallLimit;
}
