import type { ReticulumChatManager } from '../../electron/src/reticulum-chat';

type Chat = Pick<
  ReticulumChatManager,
  | 'notifyOverlayHealthChanged'
  | 'reannounceSubscriptions'
  | 'announceSubscriptionsToPeer'
>;

// A worker can subscribe before its first usable route exists. Retry once
// per admission transition, plus a targeted introduction for each new peer.
export class ChatRecovery {
  private admitted = false;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly chat: Chat) {}

  topology({
    verified,
    activeNeighbors,
  }: {
    verified: number;
    activeNeighbors: number;
  }) {
    if (!verified && !activeNeighbors) return this.reset();
    if (this.admitted) return;
    this.admitted = true;
    this.chat.notifyOverlayHealthChanged(true);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.chat.reannounceSubscriptions();
    }, 500);
    this.timer.unref();
  }

  verified(destination: string) {
    this.chat.announceSubscriptionsToPeer(destination);
  }

  reset() {
    this.admitted = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
