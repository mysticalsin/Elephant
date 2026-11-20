/** Current behaviour: every notification on the list, including other screenings. */
export function notesForShare<T extends { payload?: { shareId?: string } }>(
  items: readonly T[],
  _shareId: string,
): readonly T[] {
  return items;
}
