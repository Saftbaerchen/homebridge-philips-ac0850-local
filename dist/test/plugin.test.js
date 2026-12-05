import test from 'node:test';
import assert from 'node:assert/strict';
import { decryptPayload, encryptPayload, incrementClientKey, PayloadDecryptError, } from '../crypto.js';
import { buildBeepCommand, buildFanSpeedCommand, buildLightCommand, buildPowerCommand, buildTargetModeCommand, mapAC0850Status, pm25ToHomeKitAirQuality, unwrapStatusEnvelope, } from '../ac0850Mapper.js';
import { CoapTimeoutError, isCoapTimeoutError, PhilipsCoapClient, } from '../coapClient.js';
import { buildCoapSyncProbePacket, extractCoapPayload } from '../discovery.js';
test('crypto: AES-128-CBC encryptPayload & decryptPayload round-trip', () => {
    const initialKey = '1234ABCD';
    const payload = { state: { desired: { pwr: '1', om: '2' } } };
    const { nextClientKey, encrypted } = encryptPayload(payload, initialKey);
    assert.equal(nextClientKey, '1234ABCE');
    assert.ok(encrypted.startsWith('1234ABCE'));
    assert.ok(encrypted.length > 72);
    const decrypted = decryptPayload(encrypted);
    assert.deepEqual(decrypted, payload);
});
test('crypto: incrementClientKey wraps around 32-bit uint max', () => {
    assert.equal(incrementClientKey('FFFFFFFF'), '00000000');
    assert.equal(incrementClientKey('0000000F'), '00000010');
});
test('crypto: tamper detection rejects modified SHA-256 or ciphertext', () => {
    const { encrypted } = encryptPayload({ pwr: '1' }, '00000001');
    const tampered = `${encrypted.slice(0, -1)}${encrypted.endsWith('A') ? 'B' : 'A'}`;
    assert.throws(() => decryptPayload(tampered), PayloadDecryptError);
});
test('crypto: accepts plaintext JSON fallback', () => {
    const decoded = decryptPayload('{"state":{"reported":{"pwr":"1","pm25":14}}}');
    assert.deepEqual(decoded, { state: { reported: { pwr: '1', pm25: 14 } } });
});
test('ac0850Mapper: maps full AC0850/11 status explicitly', () => {
    const raw = {
        state: {
            reported: {
                name: 'Wohnzimmer',
                type: 'AC0850',
                modelid: 'AC0850/11',
                swversion: '1.0.3',
                DeviceId: 'PHILIPS123',
                pwr: '1',
                mode: 'M',
                om: '2',
                pm25: 18,
                aqil: 50,
                uil: '1',
                dtp: '0',
                fltsts0: 1200,
                flttotal0: 2400,
                err: 0,
            },
        },
    };
    const reported = unwrapStatusEnvelope(raw);
    const mapped = mapAC0850Status(reported);
    assert.equal(mapped.hasExpectedAC0850Keys, true);
    assert.equal(mapped.active, true);
    assert.equal(mapped.isAuto, false);
    assert.equal(mapped.fanLevel, '2');
    assert.equal(mapped.rotationSpeed, 75);
    assert.equal(mapped.pm25, 18);
    assert.equal(mapped.airQualityLevel, 2); // GOOD
    assert.equal(mapped.filterLifeLevel, 50);
    assert.equal(mapped.filterChangeNeeded, false);
    assert.equal(mapped.beepKeyDetected, 'dtp');
    assert.equal(mapped.beepOn, false);
    assert.equal(mapped.lightKeyDetected, 'uil');
    assert.equal(mapped.lightOn, true);
    assert.equal(mapped.modelId, 'AC0850/11');
});
test('ac0850Mapper: maps Sleep, Stufe 1, Stufe 2, Turbo, and Auto speeds', () => {
    assert.equal(mapAC0850Status({ pwr: '1', om: 's', mode: 'S' }).rotationSpeed, 25);
    assert.equal(mapAC0850Status({ pwr: '1', om: '1', mode: 'M' }).rotationSpeed, 50);
    assert.equal(mapAC0850Status({ pwr: '1', om: '2', mode: 'M' }).rotationSpeed, 75);
    assert.equal(mapAC0850Status({ pwr: '1', om: 't', mode: 'T' }).rotationSpeed, 100);
    assert.equal(mapAC0850Status({ pwr: '0', om: 't', mode: 'T' }).rotationSpeed, 0);
    const autoMapped = mapAC0850Status({ pwr: '1', om: 'a', mode: 'AG', pm25: 5 });
    assert.equal(autoMapped.isAuto, true);
    assert.equal(autoMapped.airQualityLevel, 1);
});
test('ac0850Mapper: PM2.5 thresholds map to HomeKit AirQuality 1..5', () => {
    assert.equal(pm25ToHomeKitAirQuality(0), 1);
    assert.equal(pm25ToHomeKitAirQuality(12), 1);
    assert.equal(pm25ToHomeKitAirQuality(13), 2);
    assert.equal(pm25ToHomeKitAirQuality(35), 2);
    assert.equal(pm25ToHomeKitAirQuality(36), 3);
    assert.equal(pm25ToHomeKitAirQuality(55), 3);
    assert.equal(pm25ToHomeKitAirQuality(56), 4);
    assert.equal(pm25ToHomeKitAirQuality(150), 4);
    assert.equal(pm25ToHomeKitAirQuality(151), 5);
});
test('ac0850Mapper: refuses blind gen3 fallback and warns clearly', () => {
    const mapped = mapAC0850Status({ D03102: 1, D03221: 12 });
    assert.equal(mapped.hasExpectedAC0850Keys, false);
    assert.ok(mapped.unknownOnlyWarning?.includes('Kein automatisches gen3-Fallback'));
});
test('ac0850Mapper: optional beep/light command builders report missing keys cleanly', () => {
    const reportedNoOptional = { pwr: '1', om: '1', pm25: 10 };
    const beepPlan = buildBeepCommand(reportedNoOptional, true, 'auto');
    assert.equal(beepPlan.supportedInStatus, false);
    assert.equal(beepPlan.resolvedKey, 'dtp');
    assert.deepEqual(beepPlan.payload, { dtp: '1' });
    const lightPlan = buildLightCommand({ pwr: '1', aqil: 100 }, false, 'auto', 80);
    assert.equal(lightPlan.supportedInStatus, true);
    assert.equal(lightPlan.resolvedKey, 'aqil');
    assert.deepEqual(lightPlan.payload, { aqil: 0 });
    assert.deepEqual(buildPowerCommand({ pwr: 1 }, false), { pwr: 0 });
    assert.deepEqual(buildTargetModeCommand({ pwr: '1', mode: 'M' }, true, '1', 'AG'), {
        pwr: '1',
        mode: 'AG',
    });
    assert.deepEqual(buildFanSpeedCommand({ pwr: '1', mode: 'AG' }, 100), {
        pwr: '1',
        om: 't',
        mode: 'T',
    });
});
test('coapClient: sync + getStatus + re-sync on PayloadDecryptError + timeout recovery', async () => {
    let syncCalls = 0;
    let statusCalls = 0;
    let resetCalls = 0;
    let shouldTimeout = false;
    const deviceStatus = { state: { reported: { pwr: '1', om: '1', pm25: 9 } } };
    const { encrypted: validEncrypted } = encryptPayload(deviceStatus, '00000010');
    const adapter = {
        setSecurityParams() { },
        async request(url) {
            if (shouldTimeout) {
                await new Promise((resolve) => setTimeout(resolve, 250));
            }
            if (url.endsWith('/sys/dev/sync')) {
                syncCalls += 1;
                return {
                    code: { major: 2, minor: 5, toString: () => '2.05' },
                    format: 0,
                    payload: Buffer.from('00000010', 'utf8'),
                };
            }
            if (url.endsWith('/sys/dev/status')) {
                statusCalls += 1;
                // Erster Status-Aufruf liefert korrupte Payload -> erzwingt Re-Sync
                const payload = statusCalls === 1 ? 'BADDATA' : validEncrypted;
                return {
                    code: { major: 2, minor: 5, toString: () => '2.05' },
                    format: 0,
                    payload: Buffer.from(payload, 'utf8'),
                };
            }
            return {
                code: { major: 2, minor: 4, toString: () => '2.04' },
                format: 0,
            };
        },
        async observe() { },
        stopObserving() { },
        reset() {
            resetCalls += 1;
        },
    };
    const client = new PhilipsCoapClient({
        host: '192.168.178.39',
        port: 5683,
        transport: 'coap',
        timeoutMs: 60,
        adapter,
    });
    const status = await client.getStatus();
    assert.equal(syncCalls, 2); // initial sync + auto re-sync after bad payload
    assert.equal(statusCalls, 2);
    assert.equal(status.reported.pm25, 9);
    await client.sendControl({ pwr: '0' });
    shouldTimeout = true;
    await assert.rejects(() => client.getStatus(), (err) => {
        assert.ok(err instanceof CoapTimeoutError);
        assert.equal(isCoapTimeoutError(err), true);
        return true;
    });
    assert.ok(resetCalls >= 1);
});
test('discovery: buildCoapSyncProbePacket encodes /sys/dev/sync and extractCoapPayload reads response', () => {
    const pkt = buildCoapSyncProbePacket(42, Buffer.from([0xaa, 0xbb]));
    assert.equal(pkt[0], 0x42);
    assert.equal(pkt[1], 0x02);
    const payload = extractCoapPayload(pkt);
    assert.ok(payload && /^[0-9A-F]{8}$/.test(payload));
});
//# sourceMappingURL=plugin.test.js.map