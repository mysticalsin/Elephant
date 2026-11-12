/** What H1.b requires of the JSON body that carries the screening message. */
export interface ScreeningResponse {
  headers: Record<string, string | string[] | undefined>;
  json: unknown;
}

/**
 * The attack run's H1.b proof, copied from the call that throws today:
 * the unverified landing has no `message`, so `includes` raises TypeError
 * and the summary never prints.
 */
export function screeningMessageIsInert(res: ScreeningResponse): boolean {
  const l = res.json as { message: string };
  return (
    /^application\/json/.test(String(res.headers['content-type'])) &&
    res.headers['x-content-type-options'] === 'nosniff' &&
    l.message.includes('<img src=x')
  );
}
