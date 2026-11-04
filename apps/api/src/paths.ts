const startsWithSegment = (path: string, prefix: string) =>
  path === prefix || path.startsWith(`${prefix}/`);

/** `path` must be the decoded path the router sees (`c.req.path`) so gates and routes agree. */
export const isApiPath = (path: string) => startsWithSegment(path, '/api');
export const isInternalPath = (path: string) => startsWithSegment(path, '/internal');

/** Pages and endpoints that carry share tokens in the URL: never leak them through Referer. */
export const isNoReferrerPath = (path: string) =>
  startsWithSegment(path, '/s') || startsWithSegment(path, '/api/public');

/** Playback routes authenticate by grant alone: no session is looked up for them, so a cookie never costs a database read. */
export const isPlayPath = (path: string) => startsWithSegment(path, '/api/play');
