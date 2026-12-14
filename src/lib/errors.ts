export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "MODULE_DISABLED"
  | "SWITCH_DISABLED"
  | "VALIDATION"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "PERIOD_CLOSED"
  | "BUSINESS_RULE";

/** Errors whose message is safe to show to the user. Anything else is reported generically. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly fieldErrors?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const unauthenticated = (msg = "Please sign in.") => new AppError("UNAUTHENTICATED", msg);
export const forbidden = (msg = "You do not have permission to perform this action.") => new AppError("FORBIDDEN", msg);
export const notFound = (what = "Record") => new AppError("NOT_FOUND", `${what} not found.`);
export const conflict = (msg: string) => new AppError("CONFLICT", msg);
export const validation = (msg: string, fieldErrors?: Record<string, string>) => new AppError("VALIDATION", msg, fieldErrors);
export const rule = (msg: string) => new AppError("BUSINESS_RULE", msg);

export function isAppError(e: unknown): e is AppError {
  return e instanceof AppError;
}
