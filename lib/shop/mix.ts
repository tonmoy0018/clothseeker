/**
 * Takes items from each list in turn (first of each, then second of each, …), so a short selection
 * shows every list: the home page uses it to show women's and men's pieces side by side.
 */
export function interleave<T>(lists: readonly (readonly T[])[], limit = Infinity): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest && out.length < limit; i++) {
    for (const list of lists) {
      const item = list[i];
      if (item !== undefined && out.length < limit) out.push(item);
    }
  }
  return out;
}
