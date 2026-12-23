let nextId = 0;
export function makeId() {
  nextId += 1;
  return `${Date.now()}-${nextId}`;
}
