import { Directory, File, Paths } from 'expo-file-system';

// Artwork worn in Live FX, kept in the app's documents so it is still there after the app restarts
// (the Character tab's artwork lives only in memory). Holds pictures picked in Live FX and copies
// of the Character tab's artwork. index.json maps each source to its saved copy, so nothing is
// saved twice.
// 'fx-art': worn on the face or shirt. 'fx-props': held in the hand.
export type SavedKind = 'fx-art' | 'fx-props';
const folder = (kind: SavedKind) => new Directory(Paths.document, kind);
const indexFile = (kind: SavedKind) => new File(folder(kind), 'index.json');

// `name`: what a made prop was called ("red fireball"), to ask for it by voice.
type Index = { source: string; file: string; name?: string }[];

// A short key for a source URI (data: URIs can be megabytes long). A file in the app's documents
// is keyed by its path inside them: iOS moves the app's folder when the app is reinstalled or
// updated, and its pictures (and their names) must still be found.
function keyOf(uri: string) {
  const inDocuments = uri.startsWith('file://') ? uri.indexOf('/Documents/') : -1;
  if (inDocuments >= 0) return `doc:${uri.slice(inDocuments + '/Documents/'.length)}`;
  return `${uri.length}:${uri.slice(0, 40)}:${uri.slice(-80)}`;
}

// Keys saved before documents were keyed by their path: the same, from their (whole) tail.
function stableKey(key: string) {
  if (key.startsWith('doc:') || !key.includes(':file://')) return key;
  const at = key.indexOf('/Documents/');
  return at >= 0 ? `doc:${key.slice(at + '/Documents/'.length)}` : key;
}

// index.json is read, changed and written back. One at a time: two props finishing together would
// otherwise each write the list without the other's name, and that prop would be paid for again.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work, work);
  last = mine;
  return mine;
}

async function readIndex(kind: SavedKind): Promise<Index> {
  const file = indexFile(kind);
  if (!file.exists) return [];
  try {
    const index = JSON.parse(await file.text()) as Index;
    // One entry per key, the newest (with its name) winning.
    const byKey = new Map<string, Index[number]>();
    for (const entry of index) {
      const source = stableKey(entry.source);
      const before = byKey.get(source);
      byKey.delete(source);
      byKey.set(source, { ...entry, source, name: entry.name ?? before?.name });
    }
    return [...byKey.values()];
  } catch {
    return [];
  }
}

// Saved artwork, oldest first, with names where known.
export async function listSavedEntries(kind: SavedKind = 'fx-art'): Promise<{ uri: string; name: string }[]> {
  const dir = folder(kind);
  if (!dir.exists) return [];
  const index = await inTurn(() => readIndex(kind));
  return index
    .map((entry) => ({ file: new File(dir, entry.file), name: entry.name ?? '' }))
    .filter((e) => e.file.exists)
    .map((e) => ({ uri: e.file.uri, name: e.name }));
}

// The names the given source pictures were saved with ("red mug"), in the same order; '' where none.
export async function namesOf(sources: string[], kind: SavedKind = 'fx-props'): Promise<string[]> {
  const index = await inTurn(() => readIndex(kind));
  const byKey = new Map(index.map((entry) => [entry.source, entry.name ?? '']));
  return sources.map((uri) => byKey.get(keyOf(uri)) ?? '');
}

// Saved artwork, oldest first, as file:// URIs.
export async function listSavedArt(kind: SavedKind = 'fx-art'): Promise<string[]> {
  const dir = folder(kind);
  if (!dir.exists) return [];
  const index = await inTurn(() => readIndex(kind));
  return index
    .map((entry) => new File(dir, entry.file))
    .filter((f) => f.exists)
    .map((f) => f.uri);
}

export function bytesFromBase64(base64: string) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Saves a copy of an image (file:// or data: URI) unless it was saved before; returns its file:// URI.
export function saveArt(uri: string, kind: SavedKind = 'fx-art', name?: string): Promise<string> {
  return inTurn(() => save(uri, kind, name));
}

async function save(uri: string, kind: SavedKind, name?: string): Promise<string> {
  const dir = folder(kind);
  if (!dir.exists) dir.create({ idempotent: true, intermediates: true });
  const index = await readIndex(kind);
  const key = keyOf(uri);
  const known = index.find((entry) => entry.source === key);
  if (known && new File(dir, known.file).exists) {
    // Every address of the same saved copy gets the name (a prop named after the studio moved it
    // is still found by its new address).
    if (name && index.some((entry) => entry.file === known.file && entry.name !== name)) {
      for (const entry of index) if (entry.file === known.file) entry.name = name;
      await indexFile(kind).write(JSON.stringify(index));
    }
    return new File(dir, known.file).uri;
  }

  const extension = uri.startsWith('data:image/png') || uri.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
  const fileName = `${Date.now()}-${Math.round(Math.random() * 1e6)}.${extension}`;
  const target = new File(dir, fileName);
  if (uri.startsWith('data:')) {
    target.create();
    await target.write(bytesFromBase64(uri.slice(uri.indexOf(',') + 1)));
  } else {
    await new File(uri).copy(target);
  }
  const next = [
    ...index.filter((entry) => entry.source !== key),
    { source: key, file: fileName, ...(name ? { name } : {}) },
  ];
  const file = indexFile(kind);
  if (!file.exists) file.create();
  await file.write(JSON.stringify(next));
  return target.uri;
}

// A source picture that now lives at a new address (the studio moves new props into lasting
// storage): the new address finds the same saved copy and name ("mask"). Removing either removes both.
export function aliasArt(from: string, to: string, kind: SavedKind = 'fx-props') {
  return inTurn(async () => {
    const index = await readIndex(kind);
    const known = index.find((entry) => entry.source === keyOf(from));
    if (!known || index.some((entry) => entry.source === keyOf(to))) return;
    await indexFile(kind).write(JSON.stringify([...index, { ...known, source: keyOf(to) }]));
  });
}

// Deletes the saved copy of a source picture (removed in the Artwork screen), if there is one.
export function forgetArt(sourceUri: string, kind: SavedKind = 'fx-art') {
  return inTurn(async () => {
    const index = await readIndex(kind);
    const known = index.find((entry) => entry.source === keyOf(sourceUri));
    if (known) await remove(new File(folder(kind), known.file).uri, kind);
  });
}

export function removeArt(savedUri: string, kind: SavedKind = 'fx-art') {
  return inTurn(() => remove(savedUri, kind));
}

async function remove(savedUri: string, kind: SavedKind) {
  const index = await readIndex(kind);
  const file = new File(savedUri);
  const next = index.filter((entry) => new File(folder(kind), entry.file).uri !== file.uri);
  if (file.exists) file.delete();
  await indexFile(kind).write(JSON.stringify(next));
}
