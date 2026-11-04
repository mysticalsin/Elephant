/**
 * Rewrites every URI in an HLS playlist (URI lines and `URI="..."` attributes) through `makeUrl`, so the player
 * only ever sees Worker URLs. A hand-rolled pass over lines on purpose: the playlists are machine-written by our
 * own transcoder and rewriting must leave every other byte untouched, which a parse-and-serialise library
 * (hls-parser, m3u8-parser) does not guarantee.
 *
 * `makeUrl` receives the URI exactly as written (relative to the playlist, or absolute if a manifest ever held one)
 * and decides what it becomes; it may throw to refuse a URI.
 */
export function rewriteManifest(text: string, makeUrl: (uri: string) => string): string {
  return text
    .split('\n')
    .map((line) => {
      const cr = line.endsWith('\r') ? '\r' : '';
      const body = cr ? line.slice(0, -1) : line;
      if (body.trim() === '') return line;
      if (!body.startsWith('#')) return makeUrl(body.trim()) + cr;
      // Only tags carry attributes; a plain comment ("# ...") is left alone.
      if (!body.startsWith('#EXT')) return line;
      return (
        body.replace(/([,:])URI="([^"]*)"/g, (_m, lead: string, uri: string) => {
          return `${lead}URI="${makeUrl(uri)}"`;
        }) + cr
      );
    })
    .join('\n');
}
