import { type ServerEvent, serverEventSchema } from "@storyboard/shared";

const URL = "/api/events";
const FIRST_RETRY_MS = 1000;
const MAX_RETRY_MS = 15_000;

const EVENT_TYPES = serverEventSchema.options.map((option) => option.shape.type.value);

interface LiveHandlers {
  onEvent: (event: ServerEvent) => void;
  /** Events are not repeated after a break, so everything must be read again. */
  onConnected: () => void;
}

/** Keeps one event stream open while the tab is visible. */
export class LiveUpdates {
  private source: EventSource | null = null;
  private retryTimer: number | undefined;
  private failures = 0;

  private connected = true;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly handlers: LiveHandlers) {}

  start(): () => void {
    document.addEventListener("visibilitychange", this.followVisibility);
    this.followVisibility();

    return () => {
      document.removeEventListener("visibilitychange", this.followVisibility);
      this.close();
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  isConnected = (): boolean => this.connected;

  /** Chrome allows 6 connections per host, so hidden tabs must not hold one each. */
  private followVisibility = (): void => {
    if (document.visibilityState === "hidden") this.close();
    else if (!this.source) this.open();
  };

  private open(): void {
    const source = new EventSource(URL);
    this.source = source;

    source.onopen = () => {
      this.failures = 0;
      this.setConnected(true);
      this.handlers.onConnected();
    };

    source.onerror = () => {
      this.setConnected(false);
      // Otherwise the browser reconnects by itself.
      if (source.readyState === EventSource.CLOSED) this.reopenLater();
    };

    for (const type of EVENT_TYPES) {
      source.addEventListener(type, (message) => this.receive(type, message.data));
    }
  }

  private close(): void {
    window.clearTimeout(this.retryTimer);
    this.source?.close();
    this.source = null;
  }

  private reopenLater(): void {
    this.close();

    const delay = Math.min(FIRST_RETRY_MS * 2 ** this.failures, MAX_RETRY_MS);
    this.failures += 1;
    this.retryTimer = window.setTimeout(() => this.open(), delay);
  }

  private receive(type: string, text: string): void {
    const parsed = parseEvent(type, text);
    if (parsed) {
      this.handlers.onEvent(parsed);
      return;
    }

    // What changed is unknown, so the only safe answer is to read everything.
    this.handlers.onConnected();
  }

  private setConnected(connected: boolean): void {
    if (connected === this.connected) return;

    this.connected = connected;
    for (const listener of this.listeners) listener();
  }
}

function parseEvent(type: string, text: string): ServerEvent | null {
  try {
    return serverEventSchema.parse({ type, data: JSON.parse(text) });
  } catch (error) {
    console.error(`Unexpected event ${type}`, error);
    return null;
  }
}
