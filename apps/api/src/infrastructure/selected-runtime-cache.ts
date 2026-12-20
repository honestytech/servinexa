import { ControlRejected } from "../application/control-policy.js";

export class SelectedRuntimeCache<T> {
  private readonly entries = new Map<string, {value: T; users: number}>();
  private readonly selections = new Map<string, string>();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly capacity: number,
    private readonly canRetire: (id: string) => Promise<boolean>,
  ) {}
  select(scope: string, id: string) {
    this.selections.set(scope, id);
  }
  get(id: string) {
    return this.entries.get(id)?.value;
  }
  async use<R>(id: string, create: () => T, work: () => Promise<R>): Promise<R> {
    const reservation = this.tail.then(async () => {
      let entry = this.entries.get(id);
      if (!entry) {
        if (this.entries.size >= this.capacity) {
          for (const [candidate, retained] of this.entries) {
            if (retained.users || [...this.selections.values()].includes(candidate) ||
              !await this.canRetire(candidate)) continue;
            if (retained.users || [...this.selections.values()].includes(candidate)) continue;
            this.entries.delete(candidate);
            break;
          }
        }
        if (this.entries.size >= this.capacity)
          throw new ControlRejected(503, "NATIVE_USSD_RUNTIME_CAPACITY");
        entry = {value: create(), users: 0};
      }
      entry.users++;
      this.entries.delete(id);
      this.entries.set(id, entry);
      return entry;
    });
    this.tail = reservation.catch(() => undefined);
    const entry = await reservation;
    try {
      return await work();
    } finally {
      entry.users--;
    }
  }
}
