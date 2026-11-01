// Core's production tsconfig has no DOM or Node types. This is the only platform
// global core relies on: Web Crypto, present on Workers, Node 22+, Deno and browsers.
// Excluded from tsconfig.test.json, where @types/node declares `crypto` itself.
declare const crypto: {
  getRandomValues<T extends ArrayBufferView>(array: T): T;
};
