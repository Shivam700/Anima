// The part of expo-file-system that the saved props use, in memory. Reading and writing take a moment,
// as they do on the phone.
const disk = new Map<string, string>();
const moment = () => new Promise<void>((resolve) => setImmediate(resolve));

const join = (parts: (string | { uri: string })[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');

export class File {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = join(parts);
  }
  get exists() {
    return disk.has(this.uri);
  }
  create() {
    disk.set(this.uri, '');
  }
  delete() {
    disk.delete(this.uri);
  }
  async text() {
    await moment();
    return disk.get(this.uri) ?? '';
  }
  async write(content: string) {
    await moment();
    disk.set(this.uri, content);
  }
  async copy(to: File) {
    await moment();
    disk.set(to.uri, disk.get(this.uri) ?? '');
  }
}

export class Directory {
  uri: string;
  exists = true;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = join(parts);
  }
  create() {}
}

export const Paths = { document: 'file:///app/Documents', cache: 'file:///app/Caches' };
