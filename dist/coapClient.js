import { CoapClient } from 'node-coap-client';
import { decryptPayload, encryptPayload, generateRandomClientKey, PayloadDecryptError, } from './crypto.js';
import { unwrapStatusEnvelope } from './ac0850Mapper.js';
export class CoapTimeoutError extends Error {
    constructor(message) {
        super(message);
        this.name = 'CoapTimeoutError';
    }
}
const defaultAdapter = {
    setSecurityParams(hostname, psk) {
        CoapClient.setSecurityParams(hostname, { psk });
    },
    request(url, method, payload, options) {
        return CoapClient.request(url, method, payload, options);
    },
    observe(url, method, callback, payload, options) {
        return CoapClient.observe(url, method, callback, payload, options);
    },
    stopObserving(url) {
        CoapClient.stopObserving(url);
    },
    reset(originOrHostname) {
        CoapClient.reset(originOrHostname);
    },
};
export function isCoapTimeoutError(error) {
    if (error instanceof CoapTimeoutError) {
        return true;
    }
    const msg = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return /CoapTimeoutError|timed out|timeout|retransmit counter exceeded/i.test(msg);
}
export class PhilipsCoapClient {
    host;
    port;
    transport;
    timeoutMs;
    log;
    adapter;
    clientKey = null;
    queue = Promise.resolve();
    observing = false;
    constructor(options) {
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
    get baseUrl() {
        return `${this.transport}://${this.host}:${this.port}`;
    }
    get syncUrl() {
        return `${this.baseUrl}/sys/dev/sync`;
    }
    get statusUrl() {
        return `${this.baseUrl}/sys/dev/status`;
    }
    get controlUrl() {
        return `${this.baseUrl}/sys/dev/control`;
    }
    async sync() {
        return this.runSerialized(() => this.performSync());
    }
    async getStatus() {
        return this.runSerialized(async () => {
            if (!this.clientKey) {
                await this.performSync();
            }
            try {
                return await this.fetchAndDecryptStatus();
            }
            catch (error) {
                // Bei abgelaufener Session oder Decrypt-Fehler genau einmal neu synchronisieren
                if (error instanceof PayloadDecryptError) {
                    this.log?.debug(`[${this.host}] Entschlüsselungsfehler (${error.message}) – führe erneuten /sys/dev/sync durch.`);
                    await this.performSync();
                    return await this.fetchAndDecryptStatus();
                }
                throw error;
            }
        });
    }
    async sendControl(desired) {
        return this.runSerialized(async () => {
            if (!this.clientKey) {
                await this.performSync();
            }
            try {
                await this.postEncryptedControl(desired);
            }
            catch (error) {
                if (isCoapTimeoutError(error)) {
                    throw error;
                }
                // Bei Session-Desync genau einmal re-sync + retry
                this.log?.debug(`[${this.host}] /sys/dev/control fehlgeschlagen (${error instanceof Error ? error.message : String(error)}) – versuche Re-Sync.`);
                await this.performSync();
                await this.postEncryptedControl(desired);
            }
        });
    }
    async startObserve(onStatus, onError) {
        this.stopObserve();
        this.observing = true;
        try {
            await this.runSerialized(async () => {
                if (!this.clientKey) {
                    await this.performSync();
                }
            });
            const observePromise = this.adapter.observe(this.statusUrl, 'get', (resp) => {
                if (!this.observing || !resp.payload) {
                    return;
                }
                try {
                    const rawEnvelope = decryptPayload(resp.payload);
                    const reported = unwrapStatusEnvelope(rawEnvelope);
                    onStatus({ rawEnvelope, reported });
                }
                catch (error) {
                    const err = error instanceof Error ? error : new Error(String(error));
                    onError(err);
                }
            }, undefined, {
                keepAlive: true,
                confirmable: true,
                retransmit: true,
            });
            await this.withTimeout(observePromise, 'OBSERVE /sys/dev/status');
        }
        catch (error) {
            this.stopObserve();
            this.resetConnection();
            throw error instanceof Error ? error : new Error(String(error));
        }
    }
    stopObserve() {
        if (!this.observing) {
            return;
        }
        this.observing = false;
        try {
            this.adapter.stopObserving(this.statusUrl);
        }
        catch {
            // Ignoriere Cleanup-Fehler beim Beenden der Beobachtung
        }
    }
    resetConnection() {
        this.stopObserve();
        this.clientKey = null;
        try {
            this.adapter.reset(this.host);
        }
        catch {
            // Ignoriere Socket-Reset-Fehler
        }
    }
    async performSync() {
        const challenge = generateRandomClientKey();
        const response = await this.requestWithTimeout(this.syncUrl, 'post', Buffer.from(challenge, 'utf8'), 'POST /sys/dev/sync');
        const token = response.payload?.toString('utf8').trim() ?? '';
        if (!/^[0-9a-fA-F]{8}$/.test(token)) {
            throw new Error(`Ungültige /sys/dev/sync-Antwort vom Gerät: "${token}"`);
        }
        this.clientKey = token.toUpperCase();
        this.log?.debug(`[${this.host}] CoAP /sys/dev/sync erfolgreich (Session-Key aktualisiert).`);
        return this.clientKey;
    }
    async fetchAndDecryptStatus() {
        const response = await this.requestWithTimeout(this.statusUrl, 'get', undefined, 'GET /sys/dev/status');
        if (!response.payload || response.payload.length === 0) {
            throw new Error('Leere Nutzlast von /sys/dev/status erhalten.');
        }
        const rawEnvelope = decryptPayload(response.payload);
        const reported = unwrapStatusEnvelope(rawEnvelope);
        return { rawEnvelope, reported };
    }
    async postEncryptedControl(desired) {
        const key = this.clientKey ?? (await this.performSync());
        const { nextClientKey, encrypted } = encryptPayload({
            state: {
                desired,
            },
        }, key);
        this.clientKey = nextClientKey;
        const response = await this.requestWithTimeout(this.controlUrl, 'post', Buffer.from(encrypted, 'utf8'), 'POST /sys/dev/control');
        // CoAP 2.xx Codes haben major === 2
        if (response.code && response.code.major !== 2) {
            throw new Error(`CoAP /sys/dev/control abgelehnt (Code ${response.code.major}.${String(response.code.minor).padStart(2, '0')})`);
        }
    }
    async requestWithTimeout(url, method, payload, label) {
        const reqPromise = this.adapter.request(url, method, payload, {
            keepAlive: true,
            confirmable: true,
            retransmit: true,
        });
        return this.withTimeout(reqPromise, label);
    }
    async withTimeout(promise, label) {
        // Verhindert unhandledRejection, falls Promise nach Timeout oder Reset noch rejectet
        promise.catch(() => undefined);
        let timer;
        try {
            return await Promise.race([
                promise,
                new Promise((_, reject) => {
                    timer = setTimeout(() => {
                        this.resetConnection();
                        reject(new CoapTimeoutError(`${label} Timeout nach ${this.timeoutMs} ms (${this.host})`));
                    }, this.timeoutMs);
                }),
            ]);
        }
        catch (error) {
            if (isCoapTimeoutError(error)) {
                this.resetConnection();
                throw error instanceof CoapTimeoutError
                    ? error
                    : new CoapTimeoutError(error instanceof Error ? error.message : String(error));
            }
            throw error;
        }
        finally {
            if (timer) {
                clearTimeout(timer);
            }
        }
    }
    runSerialized(task) {
        const run = this.queue.then(task, task);
        this.queue = run.catch(() => undefined);
        return run;
    }
}
//# sourceMappingURL=coapClient.js.map