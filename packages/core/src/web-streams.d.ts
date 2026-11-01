// Core's production tsconfig has no DOM or Node types. The Storage port exchanges Web Streams, which
// exist on Workers, Node 22+, Deno and browsers; this is the only stream surface core relies on.
// Deliberately opaque (core never reads a stream); real signatures apply wherever core is compiled
// with a platform lib. Excluded from tsconfig.test.json, where @types/node declares them itself.
declare class ReadableStream<R = unknown> {
  readonly locked: boolean;
  /** Present only so the class is not structurally empty. */
  readonly [Symbol.toStringTag]: string;
  getReader(): { read(): Promise<{ done: boolean; value?: R }>; releaseLock(): void };
}
