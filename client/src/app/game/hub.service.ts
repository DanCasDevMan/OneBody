import { Injectable, computed, signal } from '@angular/core';
import { HubConnection, HubConnectionBuilder, HubConnectionState, LogLevel } from '@microsoft/signalr';
import { HapticKind, HostResult, JoinResult, PartId, RoomView } from './models';

type ConnectionStatus = 'offline' | 'connecting' | 'online' | 'reconnecting';

const NAME_KEY = 'onebody.name';
const tokenKey = (code: string) => `onebody.token.${code.toUpperCase()}`;
const hostKey = (code: string) => `onebody.host.${code.toUpperCase()}`;

export interface InputEvent {
  playerId: string;
  part: PartId;
  x: number;
  y: number;
  grip: boolean;
}

/** The one connection to the game server, used by the shared screen and by phones alike. */
@Injectable({ providedIn: 'root' })
export class HubService {
  private readonly hub: HubConnection = new HubConnectionBuilder()
    .withUrl('/hubs/game')
    .withAutomaticReconnect([0, 1000, 2000, 5000, 5000, 10000, 10000, 30000])
    .configureLogging(LogLevel.Warning)
    .build();

  private starting?: Promise<void>;
  private role: { kind: 'host' | 'phone'; code: string } | null = null;

  readonly state = signal<RoomView | null>(null);
  readonly status = signal<ConnectionStatus>('offline');
  readonly error = signal<string | null>(null);
  readonly meId = signal<string | null>(null);

  readonly me = computed(() => this.state()?.players.find((p) => p.id === this.meId()) ?? null);

  /** Set by the shared screen: called for every pad movement from every phone. */
  onInput: ((e: InputEvent) => void) | null = null;
  /** Set by a phone: called when the shared screen wants this phone to buzz. */
  onHaptic: ((kind: HapticKind) => void) | null = null;

  constructor() {
    this.hub.on('state', (view: RoomView) => this.state.set(view));
    this.hub.on('input', (playerId: string, part: PartId, x: number, y: number, grip: boolean) =>
      this.onInput?.({ playerId, part, x, y, grip }),
    );
    this.hub.on('haptic', (kind: HapticKind) => this.onHaptic?.(kind));
    this.hub.onreconnecting(() => this.status.set('reconnecting'));
    this.hub.onreconnected(async () => {
      this.status.set('online');
      // A new connection id: tell the server who this is again.
      if (this.role?.kind === 'host') await this.hostRejoin(this.role.code);
      else if (this.role?.kind === 'phone') await this.rejoin(this.role.code);
    });
    this.hub.onclose(() => this.status.set('offline'));
  }

  get savedName(): string {
    return localStorage.getItem(NAME_KEY) ?? '';
  }

  // ---- Shared screen ----

  async hostCreate(): Promise<string> {
    const result = await this.invoke<HostResult>('HostCreate');
    sessionStorage.setItem(hostKey(result.code), result.hostToken);
    this.role = { kind: 'host', code: result.code };
    return result.code;
  }

  /** Back to a room this tab was hosting (a refresh). False if it is gone. */
  async hostRejoin(code: string): Promise<boolean> {
    const token = sessionStorage.getItem(hostKey(code));
    if (!token) return false;
    try {
      await this.call('HostRejoin', [code.toUpperCase(), token], true);
      this.role = { kind: 'host', code: code.toUpperCase() };
      return true;
    } catch {
      sessionStorage.removeItem(hostKey(code));
      return false;
    }
  }

  hostStart = (teams: number) => this.invoke('HostStart', teams);
  hostFinish = (level: string, time: number, faceplants: number, grabbedFlag: boolean, winner: number) =>
    this.invoke('HostFinish', level, time, faceplants, grabbedFlag, winner);
  hostBackToLobby = () => this.invoke('HostBackToLobby');
  hostKick = (playerId: string) => this.invoke('HostKick', playerId);

  /** Fire-and-forget buzz on one phone. */
  hostHaptic(playerId: string, kind: HapticKind) {
    if (this.hub.state === HubConnectionState.Connected) this.hub.send('HostHaptic', playerId, kind).catch(() => undefined);
  }

  // ---- Phones ----

  async join(code: string, name: string): Promise<string> {
    const result = await this.invoke<JoinResult>('Join', code.trim().toUpperCase(), name.trim());
    localStorage.setItem(NAME_KEY, name.trim());
    // Session storage survives a refresh of this tab; local storage survives a phone closing the tab.
    sessionStorage.setItem(tokenKey(result.code), result.token);
    localStorage.setItem(tokenKey(result.code), result.token);
    this.meId.set(result.playerId);
    this.role = { kind: 'phone', code: result.code };
    return result.code;
  }

  async rejoin(code: string): Promise<boolean> {
    const token = sessionStorage.getItem(tokenKey(code)) ?? localStorage.getItem(tokenKey(code));
    if (!token) return false;
    try {
      const result = await this.call<JoinResult>('Rejoin', [code.toUpperCase(), token], true);
      this.meId.set(result.playerId);
      this.role = { kind: 'phone', code: result.code };
      return true;
    } catch {
      sessionStorage.removeItem(tokenKey(code));
      localStorage.removeItem(tokenKey(code));
      return false;
    }
  }

  async leave(): Promise<void> {
    const code = this.role?.code;
    if (code) {
      sessionStorage.removeItem(tokenKey(code));
      localStorage.removeItem(tokenKey(code));
    }
    this.role = null;
    this.state.set(null);
    this.meId.set(null);
    await this.invoke('Leave').catch(() => undefined);
  }

  /** Pad movement. Many per second, so it is sent without waiting for an answer. */
  input(slot: number, x: number, y: number, grip: boolean) {
    if (this.hub.state !== HubConnectionState.Connected) return;
    this.hub.send('Input', slot, round(x), round(y), grip).catch(() => undefined);
  }

  // ---- Plumbing ----

  private async connect(): Promise<void> {
    if (this.hub.state === HubConnectionState.Connected) return;
    this.starting ??= (async () => {
      this.status.set('connecting');
      try {
        await this.hub.start();
        this.status.set('online');
      } catch (e) {
        this.status.set('offline');
        throw e;
      } finally {
        this.starting = undefined;
      }
    })();
    return this.starting;
  }

  private invoke<T = void>(method: string, ...args: unknown[]): Promise<T> {
    return this.call<T>(method, args, false);
  }

  /** Calls the server. Rule errors ("Someone already has that name") land in `error` for the toast, and rethrow. */
  private async call<T>(method: string, args: unknown[], quiet: boolean): Promise<T> {
    try {
      await this.connect();
      const result = await this.hub.invoke<T>(method, ...args);
      this.error.set(null);
      return result;
    } catch (e) {
      if (!quiet) this.error.set(readable(e));
      throw e;
    }
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** "An unexpected error occurred invoking 'X' on the server. HubException: Pick a name first." → "Pick a name first." */
function readable(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  const hubMessage = message.split('HubException: ')[1];
  if (hubMessage) return hubMessage;
  if (/connection|fetch|negotiat/i.test(message)) return "Can't reach the game server. Check your connection.";
  return 'Something went wrong. Try again.';
}
