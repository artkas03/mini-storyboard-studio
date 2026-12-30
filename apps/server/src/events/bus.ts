import type { ServerEvent } from "@storyboard/shared";
import type { FastifyBaseLogger } from "fastify";

type Listener = (event: ServerEvent) => void;

export class EventBus {
  private readonly listeners = new Set<Listener>();

  constructor(private readonly log: Pick<FastifyBaseLogger, "error">) {}

  /** Returns a function that ends the subscription. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Never throws: one broken listener must not affect the others or the sender. */
  publish(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.log.error({ type: event.type, err: error }, "An event listener failed");
      }
    }
  }
}
