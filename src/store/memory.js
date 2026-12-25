// In-memory store for local runs and tests. Same interface as dynamo.js.
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

export class MemoryStore {
  cases = new Map();
  values = new Map();
  rates = new Map();
  locks = new Map();

  async createCase(c) {
    if (this.cases.has(c.id)) return false;
    this.cases.set(c.id, copy(c));
    return true;
  }

  async getCase(id) {
    return copy(this.cases.get(id)) || null;
  }

  async saveCase(c) {
    this.cases.set(c.id, copy(c));
  }

  async listCases(tenant) {
    const { summary } = await import('../case.js');
    return [...this.cases.values()].filter((c) => c.tenant === tenant).map((c) => copy(summary(c)));
  }

  async dueCases(before, limit = 50) {
    return [...this.cases.values()]
      .filter((c) => c.dueAt && c.dueAt <= before)
      .sort((a, b) => a.dueAt - b.dueAt)
      .slice(0, limit)
      .map((c) => c.id);
  }

  async takeRate(key, limit) {
    const used = this.rates.get(key) || 0;
    if (used >= limit) return false;
    this.rates.set(key, used + 1);
    return true;
  }

  async getValue(key) {
    return copy(this.values.get(key)) ?? null;
  }

  async putValue(key, value) {
    this.values.set(key, copy(value));
  }

  /** Runs fn while nobody else holds the lock. With wait=false it returns null when the lock is taken. */
  async withLock(name, fn, { wait = true } = {}) {
    const held = this.locks.get(name);
    if (held && !wait) return null;
    const run = (held || Promise.resolve()).then(fn);
    const settled = run.catch(() => {});
    this.locks.set(name, settled);
    settled.then(() => this.locks.get(name) === settled && this.locks.delete(name));
    return run;
  }
}
