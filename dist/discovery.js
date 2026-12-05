import dgram from 'node:dgram';
import os from 'node:os';
import { PhilipsCoapClient } from './coapClient.js';
import { generateRandomClientKey } from './crypto.js';
import { mapAC0850Status } from './ac0850Mapper.js';
import { DEFAULT_COAP_PORT } from './settings.js';
export function buildCoapSyncProbePacket(messageId, token) {
    const challenge = Buffer.from(generateRandomClientKey(), 'utf8');
    const header = Buffer.alloc(4);
    header[0] = 0x40 | (token.length & 0x0f); // Ver=1, CON(0), TKL
    header[1] = 0x02; // POST (0.02)
    header.writeUInt16BE(messageId & 0xffff, 2);
    // Uri-Path options (Option 11): "sys", "dev", "sync"
    const options = Buffer.from([
        0xb3, ...Buffer.from('sys', 'ascii'),
        0x03, ...Buffer.from('dev', 'ascii'),
        0x04, ...Buffer.from('sync', 'ascii'),
        0xff, // Payload marker
    ]);
    return Buffer.concat([header, token, options, challenge]);
}
export function extractCoapPayload(packet) {
    if (packet.length < 4) {
        return null;
    }
    const tkl = packet[0] & 0x0f;
    const markerIndex = packet.indexOf(0xff, 4 + tkl);
    if (markerIndex === -1 || markerIndex + 1 >= packet.length) {
        return null;
    }
    return packet.subarray(markerIndex + 1).toString('utf8').trim();
}
export function collectLocalSubnetTargets() {
    const interfaces = os.networkInterfaces();
    const targets = new Set();
    for (const addrs of Object.values(interfaces)) {
        if (!addrs) {
            continue;
        }
        for (const addr of addrs) {
            if (addr.family !== 'IPv4' || addr.internal) {
                continue;
            }
            const parts = addr.address.split('.');
            if (parts.length !== 4) {
                continue;
            }
            const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
            for (let hostOctet = 1; hostOctet <= 254; hostOctet++) {
                const candidate = `${prefix}.${hostOctet}`;
                if (candidate !== addr.address) {
                    targets.add(candidate);
                }
            }
        }
    }
    return [...targets];
}
export async function discoverPhilipsDevices(log, timeoutMs, port = DEFAULT_COAP_PORT) {
    const targets = collectLocalSubnetTargets();
    if (targets.length === 0) {
        log.debug('Netzwerk-Scan: Keine lokalen IPv4-Subnetze gefunden.');
        return [];
    }
    log.info(`Starte lokalen CoAP-Netzwerk-Scan über ${targets.length} Adressen (Port ${port}/UDP)...`);
    const candidates = await probeCoapHosts(targets, port, timeoutMs, log);
    if (candidates.length === 0) {
        log.info('Netzwerk-Scan abgeschlossen: Keine zusätzlichen Philips CoAP-Geräte gefunden.');
        return [];
    }
    const verified = [];
    for (const host of candidates) {
        const client = new PhilipsCoapClient({
            host,
            port,
            transport: 'coap',
            timeoutMs: Math.min(timeoutMs, 3500),
            log,
        });
        try {
            const status = await client.getStatus();
            const mapped = mapAC0850Status(status.reported);
            verified.push({
                host,
                port,
                name: mapped.deviceName || mapped.modelId || `Philips ${host}`,
                modelId: mapped.modelId,
                deviceId: mapped.deviceId,
            });
            log.info(`Netzwerk-Scan: Gerät gefunden unter ${host}:${port} (Modell: ${mapped.modelId ?? 'unbekannt'}, Name: ${mapped.deviceName ?? '-'})`);
        }
        catch (error) {
            log.debug(`Netzwerk-Scan: Host ${host} antwortete auf /sys/dev/sync, Statusabfrage fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`);
        }
        finally {
            client.resetConnection();
        }
    }
    return verified;
}
function probeCoapHosts(targets, port, timeoutMs, log) {
    return new Promise((resolve) => {
        const found = new Set();
        const socket = dgram.createSocket('udp4');
        let closed = false;
        const finish = () => {
            if (closed) {
                return;
            }
            closed = true;
            try {
                socket.close();
            }
            catch {
                // ignore
            }
            resolve([...found]);
        };
        socket.on('error', (err) => {
            log.debug(`Netzwerk-Scan Socket-Fehler: ${err.message}`);
            finish();
        });
        socket.on('message', (msg, rinfo) => {
            const payload = extractCoapPayload(msg);
            if (payload && /^[0-9a-fA-F]{8}$/.test(payload)) {
                found.add(rinfo.address);
            }
        });
        socket.bind(0, () => {
            let idx = 0;
            const batchSize = 32;
            const sendNextBatch = () => {
                if (closed) {
                    return;
                }
                const end = Math.min(idx + batchSize, targets.length);
                for (; idx < end; idx++) {
                    const host = targets[idx];
                    const token = Buffer.from([(idx >> 8) & 0xff, idx & 0xff]);
                    const pkt = buildCoapSyncProbePacket(idx + 1, token);
                    socket.send(pkt, port, host, () => {
                        // Einzelne ICMP/Send-Fehler pro Host ignorieren
                    });
                }
                if (idx < targets.length) {
                    setTimeout(sendNextBatch, 25);
                }
            };
            sendNextBatch();
            setTimeout(finish, timeoutMs);
        });
    });
}
//# sourceMappingURL=discovery.js.map