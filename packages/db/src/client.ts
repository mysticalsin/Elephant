import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import * as schema from './schema.js';

export type Db = DrizzleD1Database<typeof schema>;

/** Typed Drizzle instance over a D1 binding. */
export function createDb(d1: D1Database): Db {
  return drizzle(d1, { schema });
}
