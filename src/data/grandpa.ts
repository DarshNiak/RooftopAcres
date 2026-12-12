// The neighbour grandpa (guide, Co-op orders): one of three names per farm, picked from the
// farm id so it never changes and every friend on the farm meets the same grandpa.
export const GRANDPAS = ['Manubapa', 'Nathubapa', 'Bhimubapa'] as const;

export function grandpaName(farmId: string): string {
  let h = 7;
  for (let i = 0; i < farmId.length; i++) h = (h * 31 + farmId.charCodeAt(i)) >>> 0;
  return GRANDPAS[h % GRANDPAS.length];
}
