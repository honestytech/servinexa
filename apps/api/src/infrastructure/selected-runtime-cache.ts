import { ControlRejected } from "../application/control-policy.js";

export class SelectedRuntimeCache<T> {
  private readonly entries = new Map<string, {value: T; users: number}>();
  private readonly selections = new Map<string, string>();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly capacity: number,
    private readonly canRetire: (ids: readonly string[]) => Promise<readonly string[]>,
  ) {}
  select(scope: string, id: string) {
    this.selections.set(scope, id);
  }
  get(id: string) {
    return this.entries.get(id)?.value;
  }
  async use<R>(id: string, create: () => T | Promise<T>, work: () => Promise<R>,
    prepare?: (value: T, borrowers: number) => void): Promise<R> {
    let entry = this.entries.get(id);
    if (entry) {
      entry.users++;
      this.entries.delete(id);
      this.entries.set(id, entry);
    } else {
      const reservation = this.tail.then(async () => {
        let reserved = this.entries.get(id);
        if (!reserved) {
          if (this.entries.size >= this.capacity) {
            const selected = new Set(this.selections.values());
            const idle = [...this.entries].filter(([candidate, retained]) =>
              !retained.users && !selected.has(candidate)).map(([candidate]) => candidate);
            const safe = new Set(idle.length ? await this.canRetire(idle) : []);
            for (const [candidate, retained] of this.entries) {
              if (retained.users || [...this.selections.values()].includes(candidate) ||
                !safe.has(candidate)) continue;
              if (retained.users || [...this.selections.values()].includes(candidate)) continue;
              this.entries.delete(candidate);
              break;
            }
          }
          if (this.entries.size >= this.capacity)
            throw new ControlRejected(503, "NATIVE_USSD_RUNTIME_CAPACITY");
          reserved = {value: await create(), users: 0};
        }
        reserved.users++;
        this.entries.delete(id);
        this.entries.set(id, reserved);
        return reserved;
      });
      this.tail = reservation.catch(() => undefined);
      entry = await reservation;
    }
    try {
      prepare?.(entry.value, entry.users);
      return await work();
    } finally {
      entry.users--;
    }
  }
}
