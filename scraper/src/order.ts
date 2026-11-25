/**
 * Порядок кандидатов в лиды: по очереди из каждого источника (round-robin), внутри источника мобильные номера первыми.
 * Организация, найденная в нескольких источниках, встречается один раз — на первой позиции.
 */
export function orderCandidates(lists: string[][], isMobile: (id: string) => boolean): string[] {
  const sorted = lists.map((l) => {
    const uniq = [...new Set(l)];
    return [...uniq.filter((id) => isMobile(id)), ...uniq.filter((id) => !isMobile(id))];
  });
  const out: string[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...sorted.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const l of sorted) {
      const id = l[i];
      if (id !== undefined && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}
