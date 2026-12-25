import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

// Never fall back to display names or legacy pairings when the feed is stale.
export function yingPlayers(): Map<string, string> | undefined {
  const path = process.env.YINGID_LINKS_PATH ||
    join(dirname(process.env.DATABASE_PATH || 'data/omnibot.sqlite'), 'yingid-links.json');
  try {
    const { updated, players } = JSON.parse(readFileSync(path, 'utf8'));
    const age = Date.now() - updated;
    if (!Number.isSafeInteger(updated) || age < -5000 || age > 150_000 ||
        !players || typeof players !== 'object' || Array.isArray(players)) return;
    const result = new Map<string, string>();
    const names = new Set<string>();
    for (const [id, name] of Object.entries(players)) {
      if (!/^\d{17,20}$/.test(id) || typeof name !== 'string' ||
          !/^\w{1,16}$/.test(name) || names.has(name.toLowerCase())) return;
      names.add(name.toLowerCase());
      result.set(id, name);
    }
    return result;
  } catch {
    return;
  }
}
