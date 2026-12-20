import {
  appendConversationEvents,
  mergeHeldEvents,
  RemoteCallError,
  RemoteClient,
  type AgentAnswers,
  type AgentEvent,
  type AgentId,
  type ConversationSummary,
  type RemoteActivity,
  type RemoteCredential,
  type RemoteEvent,
  type RemoteHello,
  type SocketFactory,
} from './shared';
import { setLanguage, type Language } from './i18n';

/*
 * One paired desktop as the app sees it (ADR 092, ADR 096): its hello, what runs
 * and waits across its vaults, each vault's conversations, and the conversation
 * open on the screen, kept current by the desktop's event stream through the
 * relay. It holds no React and no native module, so the desktop's own tests drive
 * it against the real desktop service.
 */

export type Connection = 'connecting' | 'connected' | 'off';

export interface ConversationState {
  scopeId: string;
  conversationId: string;
  loading: boolean;
  events: AgentEvent[];
  /** Requests waiting for an answer, oldest first. */
  requests: AgentEvent[];
  running: boolean;
  /** Events left on the desktop, before the ones shown. */
  earlier: number;
  title?: string;
}

/** Why the stream is not connected, once an attempt has failed. */
export interface ConnectionProblem {
  /**
   * The desktop's error code; NETWORK when the relay could not be reached, OFFLINE when
   * the desktop is not connected to it.
   */
  code: string;
  /** The desktop's explanation, in its language. */
  message?: string;
}

export interface SessionState {
  connection: Connection;
  problem?: ConnectionProblem;
  /**
   * The desktop no longer knows this device: it was removed there, or its key is
   * gone. The session has stopped; only pairing again brings it back.
   */
  unpaired: boolean;
  language: Language;
  hello?: RemoteHello;
  activity: RemoteActivity;
  rows: Readonly<Record<string, ConversationSummary[]>>;
  conversation?: ConversationState;
}

export interface SessionOptions {
  /** The desktop's room on the relay. */
  base: string;
  credential: RemoteCredential;
  language: Language;
  /** Opens the WebSocket to the relay; the platform's by default. */
  socket?: SocketFactory;
  /** The clock each call carries; the desktop refuses one far from its own. */
  now?: () => number;
  /** Waits before reconnecting, doubling up to the second value. */
  retry?: [first: number, max: number];
  /** A stream silent for longer than its pings is gone. */
  silence?: number;
}

/** Events of the open conversation kept in memory, newest last. */
const eventWindow = 400;

export class RemoteSession {
  readonly client: RemoteClient;
  private state: SessionState;
  private readonly listeners = new Set<() => void>();
  private following = false;
  private generation = 0;
  private abort?: AbortController;
  private wake?: () => void;
  private lastFrame = 0;
  private watchdog?: ReturnType<typeof setInterval>;
  private held: AgentEvent[] = [];
  private watched?: string;
  private rowsTimer?: ReturnType<typeof setTimeout>;
  private readonly titleLoads = new Set<string>();
  private loads = 0;
  private readonly retry: [number, number];
  private readonly silence: number;

  constructor(readonly options: SessionOptions) {
    this.client = new RemoteClient(options.base, options.credential, {
      ...(options.socket && { socket: options.socket }),
      // The desktop is back on the relay: follow it now rather than after the current wait.
      onOnline: () => this.wake?.(),
      ...(options.now && { now: options.now }),
    });
    this.retry = options.retry ?? [1000, 15000];
    this.silence = options.silence ?? 50_000;
    this.state = {
      connection: 'connecting',
      unpaired: false,
      language: options.language,
      activity: { runs: [], requests: [] },
      rows: {},
    };
  }

  // -------------------------------------------------------------------------
  // The store React reads

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.state;

  private update(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  private updateConversation(change: Partial<ConversationState>) {
    const conversation = this.state.conversation;
    if (conversation) this.update({ conversation: { ...conversation, ...change } });
  }

  // -------------------------------------------------------------------------
  // The event stream

  /** Follows the desktop until paused, closed or no longer paired. */
  start() {
    if (this.following || this.state.unpaired) return;
    this.following = true;
    const generation = ++this.generation;
    this.watchdog ??= setInterval(
      () => {
        if (this.state.connection === 'connected' && Date.now() - this.lastFrame > this.silence)
          this.abort?.abort();
      },
      Math.min(10_000, this.silence / 2),
    );
    void this.follow(generation);
  }

  /**
   * Stops following, as when the app leaves the screen, and closes the connection to the
   * relay; `start` picks up again.
   */
  pause() {
    this.following = false;
    this.generation++;
    this.abort?.abort();
    this.client.close();
    this.wake?.();
    if (this.watchdog) clearInterval(this.watchdog);
    this.watchdog = undefined;
    if (this.state.connection === 'connected') this.update({ connection: 'connecting' });
  }

  close() {
    this.pause();
    clearTimeout(this.rowsTimer);
    this.listeners.clear();
  }

  /** Reconnects now rather than after the current wait. */
  reconnect() {
    if (!this.following) return this.start();
    if (this.state.connection === 'connected') return void this.refresh().catch(() => {});
    this.wake?.();
  }

  /**
   * Whether a loop still follows: one that `pause` stopped may still be waiting on
   * its aborted stream when `start` begins the next.
   */
  private live(generation: number) {
    return this.following && generation === this.generation;
  }

  private async follow(generation: number) {
    let delay = this.retry[0];
    while (this.live(generation)) {
      const abort = new AbortController();
      this.abort = abort;
      try {
        await this.client.events((event) => this.onRemoteEvent(event), abort.signal);
        delay = this.retry[0];
      } catch (error) {
        if (error instanceof RemoteCallError && error.code === 'UNAUTHORIZED') return this.unpair();
        if (!abort.signal.aborted) {
          const problem = await this.diagnose(error);
          if (!this.live(generation)) return;
          if (problem?.code === 'UNAUTHORIZED') return this.unpair();
          this.update({ problem });
        }
      }
      if (!this.live(generation)) return;
      if (this.state.connection === 'connected') this.update({ connection: 'connecting' });
      let wake: (() => void) | undefined;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, delay);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
        this.wake = wake;
      });
      if (this.wake === wake) this.wake = undefined;
      delay = Math.min(delay * 2, this.retry[1]);
    }
  }

  /**
   * What a failed stream says. The desktop refuses a stream it cannot accept with
   * one word; a hello call is answered with the reason, such as the clocks differing.
   */
  private async diagnose(error: unknown): Promise<ConnectionProblem | undefined> {
    if (!(error instanceof RemoteCallError)) return { code: 'NETWORK' };
    if (error.code === 'INVALID_REQUEST')
      try {
        await this.client.call('hello', {});
      } catch (probe) {
        if (probe instanceof RemoteCallError) return { code: probe.code, message: probe.message };
      }
    return { code: error.code, message: error.message };
  }

  private unpair() {
    this.pause();
    this.update({ unpaired: true, connection: 'off' });
  }

  private onRemoteEvent(event: RemoteEvent) {
    this.lastFrame = Date.now();
    switch (event.type) {
      case 'ready':
        this.update({ connection: 'connected', problem: undefined, activity: event.activity });
        void this.refresh().catch(() => {});
        // What happened while the stream was down reaches the screen as it is now.
        if (this.state.conversation) void this.load().catch(() => {});
        if (this.watched) void this.loadRows(this.watched).catch(() => {});
        return;
      case 'closed':
        if (event.reason === 'revoked') return this.unpair();
        this.update({ connection: 'off' });
        return;
      case 'agent':
        return this.onAgent(event.event);
      case 'ping':
        return;
    }
  }

  private onAgent(event: AgentEvent) {
    const activity = this.state.activity;
    let { runs, requests } = activity;
    if (event.resolved) {
      requests = requests.filter((item) => item.requestId !== event.resolved);
    } else if (event.type === 'done') {
      runs = runs.filter((run) => run.runId !== event.runId);
      requests = requests.filter((item) => item.runId !== event.runId);
    } else if (event.scopeId && !event.delegate) {
      if (!runs.some((run) => run.runId === event.runId))
        runs = [
          ...runs,
          {
            runId: event.runId,
            scopeId: event.scopeId,
            conversationId: event.conversationId,
            agent: event.agent,
          },
        ];
      if ((event.type === 'permission' || event.type === 'question') && event.requestId)
        requests = [
          ...requests,
          {
            requestId: event.requestId,
            runId: event.runId,
            scopeId: event.scopeId,
            conversationId: event.conversationId,
            type: event.type,
            text: event.text.slice(0, 500),
          },
        ];
    }
    if (runs !== activity.runs || requests !== activity.requests)
      this.update({ activity: { runs, requests } });
    const open = this.state.conversation;
    if (open && event.conversationId === open.conversationId) {
      if (open.loading) this.held.push(event);
      else this.apply([event]);
    }
    if (
      this.watched &&
      event.scopeId === this.watched &&
      (event.type === 'done' || event.role === 'user')
    ) {
      const scopeId = this.watched;
      clearTimeout(this.rowsTimer);
      this.rowsTimer = setTimeout(() => void this.loadRows(scopeId).catch(() => {}), 300);
    }
  }

  // -------------------------------------------------------------------------
  // Calls

  private async call<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof RemoteCallError && error.code === 'UNAUTHORIZED') this.unpair();
      throw error;
    }
  }

  async refresh() {
    const hello = await this.call(() => this.client.call('hello', {}));
    setLanguage(hello.desktop.language);
    this.update({ hello, activity: hello.activity, language: hello.desktop.language });
  }

  async loadRows(scopeId: string) {
    const { rows } = await this.call(() => this.client.call('conversations', { scopeId }));
    this.update({ rows: { ...this.state.rows, [scopeId]: rows } });
    return rows;
  }

  /** Keeps a vault's conversation list current while it is on the screen. */
  watch(scopeId: string | undefined) {
    this.watched = scopeId;
  }

  /** Loads the lists that name the conversations running now. */
  loadRunTitles() {
    for (const run of this.state.activity.runs) {
      const scopeId = run.scopeId;
      if (!run.conversationId || this.state.rows[scopeId] || this.titleLoads.has(scopeId)) continue;
      this.titleLoads.add(scopeId);
      void this.loadRows(scopeId)
        .catch(() => {})
        .finally(() => this.titleLoads.delete(scopeId));
    }
  }

  vaultName(scopeId: string) {
    return this.state.hello?.vaults.find((vault) => vault.scopeId === scopeId)?.name;
  }

  conversationTitle(scopeId: string, conversationId?: string) {
    return this.state.rows[scopeId]?.find((row) => row.id === conversationId)?.title;
  }

  agentName(id: AgentId) {
    return this.state.hello?.agents.find((agent) => agent.id === id)?.name ?? id;
  }

  // -------------------------------------------------------------------------
  // The open conversation

  /** Shows a conversation: its snapshot, then every event that follows. */
  async open(scopeId: string, conversationId: string) {
    const previous = this.state.conversation;
    const same = previous?.conversationId === conversationId;
    this.held = [];
    this.update({
      conversation: {
        scopeId,
        conversationId,
        loading: true,
        events: same ? previous.events : [],
        requests: same ? previous.requests : [],
        running: same ? previous.running : false,
        earlier: same ? previous.earlier : 0,
        title:
          (same ? previous.title : undefined) ?? this.conversationTitle(scopeId, conversationId),
      },
    });
    await this.load();
  }

  /** Leaves the conversation on the screen; its events stop being kept. */
  leave(conversationId: string) {
    if (this.state.conversation?.conversationId !== conversationId) return;
    this.held = [];
    this.update({ conversation: undefined });
  }

  private async load() {
    const open = this.state.conversation;
    if (!open) return;
    // Only the latest load counts: an older snapshot would drop what came after it.
    const load = ++this.loads;
    this.held = [];
    this.updateConversation({ loading: true });
    try {
      const data = await this.call(() =>
        this.client.call('conversation', {
          scopeId: open.scopeId,
          conversationId: open.conversationId,
        }),
      );
      if (load !== this.loads || this.state.conversation?.conversationId !== open.conversationId)
        return;
      const held = this.held;
      this.held = [];
      const requests = new Map(data.requests.map((event) => [event.requestId!, event]));
      let running = !!data.activeRunId;
      // Requests and ends that arrived meanwhile still count.
      for (const event of held) {
        if (event.resolved) requests.delete(event.resolved);
        else if ((event.type === 'permission' || event.type === 'question') && event.requestId)
          requests.set(event.requestId, event);
        if (event.type === 'done') running = false;
        else if (!event.resolved) running = true;
      }
      this.updateConversation({
        loading: false,
        events: mergeHeldEvents(
          data.events,
          appendConversationEvents(
            [],
            held.filter((event) => !event.resolved),
          ),
        ),
        requests: [...requests.values()],
        running,
        earlier: data.earlier,
        title: data.summary?.title ?? open.title,
      });
    } catch (error) {
      if (load === this.loads) this.updateConversation({ loading: false });
      throw error;
    }
  }

  private apply(events: AgentEvent[]) {
    const open = this.state.conversation;
    if (!open) return;
    const requests = new Map(open.requests.map((event) => [event.requestId!, event]));
    let running = open.running;
    for (const event of events) {
      if (event.resolved) requests.delete(event.resolved);
      else if ((event.type === 'permission' || event.type === 'question') && event.requestId)
        requests.set(event.requestId, event);
      if (event.type === 'done') {
        running = false;
        for (const [id, request] of requests)
          if (request.runId === event.runId) requests.delete(id);
      } else if (!event.resolved) running = true;
    }
    this.updateConversation({
      events: appendConversationEvents(
        open.events,
        events.filter((event) => !event.resolved),
      ).slice(-eventWindow),
      requests: [...requests.values()],
      running,
    });
  }

  /**
   * Sends an instruction: to an open conversation, or a new one with `agent`.
   * One sent while a run continues waits in the conversation's queue.
   */
  async send(input: { scopeId: string; conversationId?: string; agent?: AgentId; prompt: string }) {
    const result = await this.call(() =>
      this.client.call('send', {
        scopeId: input.scopeId,
        prompt: input.prompt,
        ...(input.conversationId
          ? { conversationId: input.conversationId }
          : input.agent && { agent: input.agent }),
      }),
    );
    if (!input.conversationId) {
      const rows = { ...this.state.rows };
      delete rows[input.scopeId];
      this.update({ rows });
    }
    if (result.queued && this.state.conversation?.conversationId === result.conversationId)
      void this.load().catch(() => {});
    return result;
  }

  async respond(requestId: string, allow: boolean, answers?: AgentAnswers) {
    await this.call(() =>
      this.client.call('respond', { requestId, allow, ...(answers && { answers }) }),
    );
    const open = this.state.conversation;
    if (open?.requests.some((event) => event.requestId === requestId))
      this.updateConversation({
        requests: open.requests.filter((event) => event.requestId !== requestId),
      });
  }

  async cancel(scopeId: string, conversationId: string) {
    await this.call(() => this.client.call('cancel', { scopeId, conversationId }));
  }
}
