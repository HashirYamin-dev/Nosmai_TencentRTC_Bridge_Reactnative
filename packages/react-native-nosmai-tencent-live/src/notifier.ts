/** Minimal observable: the RN counterpart of Flutter's `ChangeNotifier`. */
export type Listener = () => void;

export class Notifier {
  private readonly listeners = new Set<Listener>();
  private changes = 0;

  /** Subscribes to changes; returns the unsubscribe function. */
  addListener(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.removeListener(listener);
  }

  removeListener(listener: Listener): void {
    this.listeners.delete(listener);
  }

  /** Bumped on every change; lets React hooks detect updates. */
  get version(): number {
    return this.changes;
  }

  protected notify(): void {
    this.changes += 1;
    for (const listener of [...this.listeners]) listener();
  }
}
