import { asLook, knownCharacter, type Found } from '@/fx/characters';

const API = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';
const GIVE_UP_MS = 12_000;

// A character the app doesn't know, designed from the words asked for (a tenth of a cent). null: they make no sense.
// Without the service, the closest animal among the words; an error when there is none.
export async function makeCharacter(words: string): Promise<Found | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), GIVE_UP_MS);
  try {
    const response = await fetch(`${API}/api/character`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ words }),
      signal: stop.signal,
    });
    const made = (await response.json()) as { name?: string; instead?: string; unknown?: boolean; look?: unknown };
    if (made.unknown) return null;
    const look = asLook(made.look);
    if (!response.ok || !look) throw new Error('No character came back.');
    return { name: made.name || words, instead: made.instead, look };
  } catch (problem) {
    const closest = knownCharacter(words, true);
    if (closest) return closest;
    throw problem;
  } finally {
    clearTimeout(timer);
  }
}
