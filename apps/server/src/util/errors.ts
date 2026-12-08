/**
 * Error text that is safe to log or show to the host model. Database errors carry the query
 * parameters in their message (for a segment that is the raw game state with every secret),
 * so only their name and the driver's own error code and message are kept.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  if (err.name === "DrizzleQueryError" || err.message.startsWith("Failed query:")) {
    const cause = err.cause as { code?: unknown; message?: unknown } | undefined;
    const code = typeof cause?.code === "string" ? ` ${cause.code}` : "";
    const detail = typeof cause?.message === "string" ? `: ${cause.message}` : "";
    return `DrizzleQueryError${code}${detail}`;
  }
  return `${err.name}: ${err.message}`;
}

/** What a tool failure tells the model: the reason for ordinary errors, nothing from a database error. */
export function toolErrorText(err: unknown): string {
  if (!(err instanceof Error)) return "未知错误";
  if (err.name === "DrizzleQueryError" || err.message.startsWith("Failed query:"))
    return "服务器暂时无法保存，请稍后再试";
  return err.message;
}
