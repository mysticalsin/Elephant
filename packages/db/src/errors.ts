/** Message of the underlying driver error (Drizzle wraps it as `cause` in a "Failed query" error). */
function driverMessage(err: unknown): string {
  const parts: string[] = [];
  for (let e: unknown = err, depth = 0; e instanceof Error && depth < 5; depth++) {
    parts.push(e.message);
    e = e.cause;
  }
  return parts.join(' | ');
}

/** True for a UNIQUE / PRIMARY KEY constraint violation (SQLite wording; Postgres code 23505 later). */
export function isUniqueViolation(err: unknown): boolean {
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_(UNIQUE|PRIMARYKEY)|23505/.test(
    driverMessage(err),
  );
}

/** True for a FOREIGN KEY constraint violation. */
export function isForeignKeyViolation(err: unknown): boolean {
  return /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY|23503/.test(
    driverMessage(err),
  );
}
