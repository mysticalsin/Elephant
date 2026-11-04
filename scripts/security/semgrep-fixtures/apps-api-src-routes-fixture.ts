// Fixture for .semgrep.yml: lines marked `ruleid:` must be reported, lines marked `ok:` must not.
// Never imported or compiled (excluded from tsc and eslint by path).
declare const sql: any, c: any, deps: any, jwtVerify: any, setCookie: any, token: string, cors: any;

// ruleid: vision-sql-raw-non-literal
const a = sql.raw(token);
// ok: vision-sql-raw-non-literal
const b = sql.raw('payload');
// ruleid: vision-math-random
const r = Math.random();
// ruleid: vision-dynamic-code
eval(token);
// ruleid: vision-id-param-unvalidated
await findById(deps.db, c.req.param('id'));
// ok: vision-id-param-unvalidated
await findById(deps.db, idParam(c, 'id'));
// ruleid: vision-secret-in-log
console.error('failed for', token);
// ok: vision-secret-in-log
console.error('failed:', 'Error');
// ruleid: vision-d1-prepare-interpolation
deps.d1.prepare(`SELECT * FROM x WHERE id = ${token}`);
// ok: vision-d1-prepare-interpolation
deps.d1.prepare('SELECT * FROM x WHERE id = ?').bind(token);
// ruleid: vision-jwt-verify-without-required-claims
await jwtVerify(token, deps.key, { issuer: 'x' });
// ok: vision-jwt-verify-without-required-claims
await jwtVerify(token, deps.key, { issuer: 'x', requiredClaims: ['exp'] });
// ruleid: vision-wildcard-cors
const h = { 'Access-Control-Allow-Origin': '*' };
declare function findById(...args: unknown[]): unknown;
declare function idParam(...args: unknown[]): string;
