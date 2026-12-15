export const slots = ["1", "2", "3", "4"];
const activeKey = "tom-tom-active-sailor";

function current() {
  try {
    const saved = localStorage.getItem(activeKey);
    if (saved && slots.includes(saved)) return saved;
  } catch { /* Storage blocked. */ }
  return slots[0];
}

// Pin reads and writes to this sailor until reload, even when another tab switches.
export const sailor = current();
export function storageKey(key: string): string {
  return sailor === slots[0] ? key : "tom-tom-sailor-" + sailor + ":" + key;
}

export function selectSailor(slot: string) {
  if (!slots.includes(slot)) return false;
  try {
    localStorage.setItem(activeKey, slot);
    return localStorage.getItem(activeKey) === slot;
  } catch { return false; }
}
