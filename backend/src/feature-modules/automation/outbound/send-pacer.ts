export const MIN_SEND_GAP_MS = 1_500;
export const SEND_JITTER_MS = 500;

/**
 * Spaces sends at least `gapMs` (+ jitter) apart so replies never look like a broadcast burst.
 * ponytail: per process; with several workers the gap is per worker. Move to a Redis lock if
 * the provider rate limit demands a true global gap.
 */
export class SendPacer {
  private tail: Promise<void> = Promise.resolve();
  private lastAt = 0;

  constructor(
    private readonly gapMs = MIN_SEND_GAP_MS,
    private readonly jitterMs = SEND_JITTER_MS,
    private readonly sleep = (ms: number) =>
      new Promise<void>((r) => setTimeout(r, ms)),
  ) {}

  /** Resolves when it is this caller's turn to send. */
  wait(): Promise<void> {
    const turn = this.tail.then(async () => {
      const gap = this.gapMs + Math.random() * this.jitterMs;
      const delay = this.lastAt + gap - Date.now();
      if (delay > 0) await this.sleep(delay);
      this.lastAt = Date.now();
    });
    this.tail = turn;
    return turn;
  }
}
