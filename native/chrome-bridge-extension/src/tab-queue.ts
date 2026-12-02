/** Serializes work per tab while letting distinct tabs execute in parallel. */
export class PerTabQueue {
  private readonly chains = new Map<number, Promise<unknown>>()

  enqueue<T>(tabId: number, task: () => Promise<T>): Promise<T> {
    const previous = this.chains.get(tabId) ?? Promise.resolve()
    const run = previous.then(task, task)
    const tracked = run.finally(() => {
      if (this.chains.get(tabId) === tracked) {
        this.chains.delete(tabId)
      }
    })
    this.chains.set(tabId, tracked)
    return run
  }

  clear(tabId: number): void {
    this.chains.delete(tabId)
  }
}
