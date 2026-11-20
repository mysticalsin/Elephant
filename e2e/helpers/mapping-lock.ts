/** Placeholder. Two saves of the one mapping row still run together. */
export async function withMappingLock<T>(body: () => Promise<T>): Promise<T> {
  return body();
}
