import type { Logger } from 'homebridge';
import { type CoapResponse, type RequestMethod, type RequestOptions } from 'node-coap-client';
import { type AC0850RawStatus } from './ac0850Mapper.js';
import type { CoapTransport } from './settings.js';
export declare class CoapTimeoutError extends Error {
    constructor(message: string);
}
export interface CoapTransportAdapter {
    setSecurityParams(hostname: string, psk: Record<string, string>): void;
    request(url: string, method: RequestMethod, payload?: Buffer, options?: RequestOptions): Promise<CoapResponse>;
    observe(url: string, method: RequestMethod, callback: (resp: CoapResponse) => void, payload?: Buffer, options?: RequestOptions): Promise<void>;
    stopObserving(url: string): void;
    reset(originOrHostname?: string): void;
}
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
export declare function isCoapTimeoutError(error: unknown): boolean;
export declare class PhilipsCoapClient {
    private readonly host;
    private readonly port;
    private readonly transport;
    private readonly timeoutMs;
    private readonly log?;
    private readonly adapter;
    private clientKey;
    private queue;
    private observing;
    constructor(options: PhilipsCoapClientOptions);
    private get baseUrl();
    private get syncUrl();
    private get statusUrl();
    private get controlUrl();
    sync(): Promise<string>;
    getStatus(): Promise<StatusResult>;
    sendControl(desired: Record<string, unknown>): Promise<void>;
    startObserve(onStatus: (status: StatusResult) => void, onError: (error: Error) => void): Promise<void>;
    stopObserve(): void;
    resetConnection(): void;
    private performSync;
    private fetchAndDecryptStatus;
    private postEncryptedControl;
    private requestWithTimeout;
    private withTimeout;
    private runSerialized;
}
//# sourceMappingURL=coapClient.d.ts.map