// Starts the local e2e server on plain http for tools that cannot trust the dev certificate (ZAP). Runs until killed.
import { startServer } from './lib/harness.ts';

const port = Number(process.argv[2] ?? 8797);
const server = await startServer(`zap-${port}`, port, {}, { https: false });
console.log(`listening on ${server.base}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void server.stop().then(() => process.exit(0)));
}
await new Promise(() => undefined);
