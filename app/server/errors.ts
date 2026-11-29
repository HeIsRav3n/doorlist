// Member-facing error mapping for the action dispatch.
//
// A database failure used to reach the member verbatim: Drizzle wraps a
// failed query in an error whose message is the SQL itself, with the
// database error on `.cause`, so a member could see table names, column
// names, constraint names and SQL text. A member cannot act on any of
// that, and it leaks the schema, so a database error becomes one plain
// generic message. The real error is still logged server-side for
// debugging. Validation errors (bad input, missing fields) and the
// plain-worded errors the handlers throw on purpose are not database
// errors and keep their existing messages.
export const GENERIC_DB_ERROR = "Something went wrong. Try again.";

const DB_MESSAGE_MARKERS: RegExp[] = [
  /SQLITE_/i,
  /libsql/i,
  /drizzle/i,
  /UNIQUE constraint failed/i,
  /FOREIGN KEY constraint/i,
  /no such (table|column|function)/i,
  /database (is locked|disk image is malformed|table .* already exists)/i,
  /table .* already exists/i,
  /syntax error/i,
  /CHECK constraint failed/i,
  /NOT NULL constraint failed/i,
];

// Walk the error and its `.cause` chain, collecting every message, name
// and code along it, the same shape Drizzle produces.
function errorChainText(e: unknown): string {
  let out = "";
  let cur: any = e;
  while (cur) {
    if (typeof cur.message === "string") out += ` ${cur.message}`;
    if (typeof cur.name === "string") out += ` ${cur.name}`;
    if (typeof cur.code === "string") out += ` ${cur.code}`;
    cur = cur.cause;
  }
  return out;
}

export function isDatabaseError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  let cur: any = e;
  while (cur) {
    if (typeof cur.code === "string" && /^SQLITE_/i.test(cur.code)) {
      return true;
    }
    if (
      typeof cur.name === "string" &&
      /libsql|drizzle/i.test(cur.name)
    ) {
      return true;
    }
    cur = cur.cause;
  }
  return DB_MESSAGE_MARKERS.some((re) => re.test(errorChainText(e)));
}

// The message a member sees for a thrown error: the generic line for a
// database error (with the real error logged server-side), the error's
// own plain message otherwise.
export function toMemberError(e: unknown): string {
  if (isDatabaseError(e)) {
    console.error("Doorlist action database error:", e);
    return GENERIC_DB_ERROR;
  }
  return e instanceof Error && e.message
    ? e.message
    : "Action failed";
}
