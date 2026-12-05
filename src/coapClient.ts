import type { Logger } from 'homebridge';
import { CoapClient, type CoapResponse, type RequestMethod, type RequestOptions } from 'node-coap-client';
import {
  decryptPayload,
  encryptPayload,
  generateRandomClientKey,
  PayloadDecryptError,
} from './crypto.js';
import { unwrapStatusEnvelope, type AC0850RawStatus } from './ac0850Mapper.js';
import type { CoapTransport } from './settings.js';

export class CoapTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoapTimeoutError';
  }
}

export interface CoapTransportAdapter {
  setSecurityParams(hostname: string, psk: Record<string, string>): void;
  request(
    url: string,
    method: RequestMethod,
    payload?: Buffer,
    options?: RequestOptions,
  ): Promise<CoapResponse>;
  observe(
    url: string,
    method: RequestMethod,
    callback: (resp: CoapResponse) => void,
    payload?: Buffer,
    options?: RequestOptions,
  ): Promise<void>;
  stopObserving(url: string): void;
  reset(originOrHostname?: string): void;
}

const defaultAdapter: CoapTransportAdapter = {
  setSecurityParams(hostname: string, psk: Record<string, string>): void {
    CoapClient.setSecurityParams(hostname, { psk });
  },
  request(
    url: string,
    method: RequestMethod,
    payload?: Buffer,
    options?: RequestOptions,
  ): Promise<CoapResponse> {
    return CoapClient.request(url, method, payload, options);
  },
  observe(
    url: string,
    method: RequestMethod,
    callback: (resp: CoapResponse) => void,
    payload?: Buffer,
    options?: RequestOptions,
  ): Promise<void> {
    return CoapClient.observe(url, method, callback, payload, options);
  },
  stopObserving(url: string): void {
    CoapClient.stopObserving(url);
  },
  reset(originOrHostname?: string): void {
    CoapClient.reset(originOrHostname);
  },
};

export interface PhilipsCoapClientOptions {
  host: string;
  port: number;
  transport: CoapTransport;
  timeoutMs: number;
  dtlsIdentity?: string;
  dtlsPsk?: string;
  log?: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  adapter?: CoapTransportAdapter;
}

export interface StatusResult {
  rawEnvelope: Record<string, unknown>;
  reported: AC0850RawStatus;
}

export function isCoapTimeoutError(error: unknown): boolean {
  if (error instanceof CoapTimeoutError) {
    return true;
  }
  const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return /CoapTimeoutError|timed out|timeout|retransmit counter exceeded/i.test(msg);
}

export class PhilipsCoapClient {
  private readonly host: string;
  private readonly port: number;
  private readonly transport: CoapTransport;
  private readonly timeoutMs: number;
  private readonly log?: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>;
  private readonly adapter: CoapTransportAdapter;

  private clientKey: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private observing = false;

  constructor(options: PhilipsCoapClientOptions) {
    this.host = options.host;
    this.port = options.port;
    this.transport = options.transport;
    this.timeoutMs = options.timeoutMs;
    this.log = options.log;
    this.adapter = options.adapter ?? defaultAdapter;

    if (this.transport === 'coaps' && options.dtlsIdentity && options.dtlsPsk) {
      this.adapter.setSecurityParams(this.host, {
        [options.dtlsIdentity]: options.dtlsPsk,
      });
    }
  }

  private get baseUrl(): string {
    return `${this.transport}://${this.host}:${this.port}`;
  }

  private get syncUrl(): string {
    return `${this.baseUrl}/sys/dev/sync`;
  }

  private get statusUrl(): string {
    return `${this.baseUrl}/sys/dev/status`;
  }

  private get controlUrl(): string {
    return `${this.baseUrl}/sys/dev/control`;
  }

  public async sync(): Promise<string> {
    return this.runSerialized(() => this.performSync());
  }

  public async getStatus(): Promise<StatusResult> {
    return this.runSerialized(async () => {
      if (!this.clientKey) {
        await this.performSync();
      }

      try {
        return await this.fetchAndDecryptStatus();
      } catch (error) {
        // Bei abgelaufener Session oder Decrypt-Fehler genau einmal neu synchronisieren
        if (error instanceof PayloadDecryptError) {
          this.log?.debug(
            `[${this.host}] Entschlüsselungsfehler (${error.message}) – führe erneuten /sys/dev/sync durch.`,
          );
          await this.performSync();
          return await this.fetchAndDecryptStatus();
        }
        throw error;
      }
    });
  }

  public async sendControl(desired: Record<string, unknown>): Promise<void> {
    return this.runSerialized(async () => {
      if (!this.clientKey) {
        await this.performSync();
      }

      try {
        await this.postEncryptedControl(desired);
      } catch (error) {
        if (isCoapTimeoutError(error)) {
          throw error;
        }
        // Bei Session-Desync genau einmal re-sync + retry
        this.log?.debug(
          `[${this.host}] /sys/dev/control fehlgeschlagen (${
            error instanceof Error ? error.message : String(error)
          }) – versuche Re-Sync.`,
        );
        await this.performSync();
        await this.postEncryptedControl(desired);
      }
    });
  }

  public async startObserve(
    onStatus: (status: StatusResult) => void,
    onError: (error: Error) => void,
  ): Promise<void> {
    this.stopObserve();
    this.observing = true;

    try {
      await this.runSerialized(async () => {
        if (!this.clientKey) {
          await this.performSync();
        }
      });

      const observePromise = this.adapter.observe(
        this.statusUrl,
        'get',
        (resp) => {
          if (!this.observing || !resp.payload) {
            return;
          }
          try {
            const rawEnvelope = decryptPayload(resp.payload);
            const reported = unwrapStatusEnvelope(rawEnvelope);
            onStatus({ rawEnvelope, reported });
          } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            onError(err);
          }
        },
        undefined,
        {
          keepAlive: true,
          confirmable: true,
          retransmit: true,
        },
      );

      await this.withTimeout(observePromise, 'OBSERVE /sys/dev/status');
    } catch (error) {
      this.stopObserve();
      this.resetConnection();
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  public stopObserve(): void {
    if (!this.observing) {
      return;
    }
    this.observing = false;
    try {
      this.adapter.stopObserving(this.statusUrl);
    } catch {
      // Ignoriere Cleanup-Fehler beim Beenden der Beobachtung
    }
  }

  public resetConnection(): void {
    this.stopObserve();
    this.clientKey = null;
    try {
      this.adapter.reset(this.host);
    } catch {
      // Ignoriere Socket-Reset-Fehler
    }
  }

  private async performSync(): Promise<string> {
    const challenge = generateRandomClientKey();
    const response = await this.requestWithTimeout(
      this.syncUrl,
      'post',
      Buffer.from(challenge, 'utf8'),
      'POST /sys/dev/sync',
    );

    const token = response.payload?.toString('utf8').trim() ?? '';
    if (!/^[0-9a-fA-F]{8}$/.test(token)) {
      throw new Error(`Ungültige /sys/dev/sync-Antwort vom Gerät: "${token}"`);
    }

    this.clientKey = token.toUpperCase();
    this.log?.debug(`[${this.host}] CoAP /sys/dev/sync erfolgreich (Session-Key aktualisiert).`);
    return this.clientKey;
  }

  private async fetchAndDecryptStatus(): Promise<StatusResult> {
    const response = await this.requestWithTimeout(
      this.statusUrl,
      'get',
      undefined,
      'GET /sys/dev/status',
    );

    if (!response.payload || response.payload.length === 0) {
      throw new Error('Leere Nutzlast von /sys/dev/status erhalten.');
    }

    const rawEnvelope = decryptPayload(response.payload);
    const reported = unwrapStatusEnvelope(rawEnvelope);
    return { rawEnvelope, reported };
  }

  private async postEncryptedControl(desired: Record<string, unknown>): Promise<void> {
    const key = this.clientKey ?? (await this.performSync());
    const { nextClientKey, encrypted } = encryptPayload(
      {
        state: {
          desired,
        },
      },
      key,
    );
    this.clientKey = nextClientKey;

    const response = await this.requestWithTimeout(
      this.controlUrl,
      'post',
      Buffer.from(encrypted, 'utf8'),
      'POST /sys/dev/control',
    );

    // CoAP 2.xx Codes haben major === 2
    if (response.code && response.code.major !== 2) {
      throw new Error(
        `CoAP /sys/dev/control abgelehnt (Code ${response.code.major}.${String(response.code.minor).padStart(2, '0')})`,
      );
    }
  }

  private async requestWithTimeout(
    url: string,
    method: RequestMethod,
    payload: Buffer | undefined,
    label: string,
  ): Promise<CoapResponse> {
    const reqPromise = this.adapter.request(url, method, payload, {
      keepAlive: true,
      confirmable: true,
      retransmit: true,
    });
    return this.withTimeout(reqPromise, label);
  }

  private async withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
    // Verhindert unhandledRejection, falls Promise nach Timeout oder Reset noch rejectet
    promise.catch(() => undefined);

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            this.resetConnection();
            reject(new CoapTimeoutError(`${label} Timeout nach ${this.timeoutMs} ms (${this.host})`));
          }, this.timeoutMs);
        }),
      ]);
    } catch (error) {
      if (isCoapTimeoutError(error)) {
        this.resetConnection();
        throw error instanceof CoapTimeoutError
          ? error
          : new CoapTimeoutError(error instanceof Error ? error.message : String(error));
      }
      throw error;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
