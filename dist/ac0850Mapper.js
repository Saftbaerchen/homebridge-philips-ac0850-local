export function unwrapStatusEnvelope(rawEnvelope) {
    const state = rawEnvelope.state;
    if (state && typeof state === 'object' && !Array.isArray(state)) {
        const reported = state.reported;
        if (reported && typeof reported === 'object' && !Array.isArray(reported)) {
            return reported;
        }
    }
    const directReported = rawEnvelope.reported;
    if (directReported && typeof directReported === 'object' && !Array.isArray(directReported)) {
        return directReported;
    }
    return rawEnvelope;
}
export function parseBoolFlag(value) {
    if (typeof value === 'boolean') {
        return value;
    }
    if (typeof value === 'number') {
        return value !== 0;
    }
    if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        if (normalized === '1' || normalized === 'true' || normalized === 'on') {
            return true;
        }
        if (normalized === '0' || normalized === 'false' || normalized === 'off') {
            return false;
        }
    }
    return undefined;
}
export function formatTypedBoolValue(existingSample, target) {
    if (typeof existingSample === 'number') {
        return target ? 1 : 0;
    }
    if (typeof existingSample === 'boolean') {
        return target;
    }
    return target ? '1' : '0';
}
export function speedPercentToFanLevel(speedPercent) {
    if (speedPercent <= 25) {
        return 's';
    }
    if (speedPercent <= 50) {
        return '1';
    }
    if (speedPercent <= 75) {
        return '2';
    }
    return 't';
}
export function fanLevelToSpeedPercent(level) {
    switch (level) {
        case 's':
            return 25;
        case '1':
            return 50;
        case '2':
            return 75;
        case 't':
            return 100;
    }
}
export function pm25ToHomeKitAirQuality(pm25) {
    if (pm25 <= 12) {
        return 1; // EXCELLENT
    }
    if (pm25 <= 35) {
        return 2; // GOOD
    }
    if (pm25 <= 55) {
        return 3; // FAIR
    }
    if (pm25 <= 150) {
        return 4; // INFERIOR
    }
    return 5; // POOR
}
export function mapAC0850Status(reported, preferredBeepKey = 'auto', preferredLightKey = 'auto') {
    const hasPwr = 'pwr' in reported;
    const hasOm = 'om' in reported;
    const hasMode = 'mode' in reported;
    const hasPm25 = 'pm25' in reported;
    const hasExpectedAC0850Keys = hasPwr || hasOm || hasPm25;
    let unknownOnlyWarning;
    if (!hasExpectedAC0850Keys) {
        const keys = Object.keys(reported);
        const hasGen3Style = keys.some((k) => /^D0\d+/i.test(k));
        unknownOnlyWarning = hasGen3Style
            ? `Unerwartetes Firmware-Schema erkannt (D0xxx-Keys: ${keys.join(', ')}). Kein automatisches gen3-Fallback aktiviert – bitte 'debugRawJson' prüfen.`
            : `Erwartete AC0850-Keys (pwr, om, pm25) fehlen in /sys/dev/status. Empfangene Keys: ${keys.join(', ') || '(keine)'}`;
    }
    const active = parseBoolFlag(reported.pwr) ?? false;
    const rawOm = typeof reported.om === 'string' || typeof reported.om === 'number'
        ? String(reported.om).trim().toLowerCase()
        : '';
    const rawMode = typeof reported.mode === 'string'
        ? reported.mode.trim().toUpperCase()
        : '';
    // Explizite AC0850/11 Auto-Erkennung (mode = AG / P / A oder om = a)
    const isAuto = rawMode === 'AG' ||
        rawMode === 'P' ||
        rawMode === 'A' ||
        rawOm === 'a' ||
        (!hasMode && rawOm === 'auto');
    let fanLevel = '1';
    if (rawOm === 's' || rawMode === 'S') {
        fanLevel = 's';
    }
    else if (rawOm === '1') {
        fanLevel = '1';
    }
    else if (rawOm === '2') {
        fanLevel = '2';
    }
    else if (rawOm === 't' || rawMode === 'T') {
        fanLevel = 't';
    }
    else if (rawOm === 'a' || isAuto) {
        // Im Auto-Modus liefert om häufig die aktuelle Stufe oder 'a'
        fanLevel = '1';
    }
    const rotationSpeed = active ? fanLevelToSpeedPercent(fanLevel) : 0;
    const rawPm25 = Number(reported.pm25);
    const pm25 = Number.isFinite(rawPm25) && rawPm25 >= 0 ? Math.min(1000, rawPm25) : 0;
    const airQualityLevel = pm25ToHomeKitAirQuality(pm25);
    // Filterberechnung aus fltsts0 & flttotal0
    const fltsts0 = toNonNegativeNumber(reported.fltsts0);
    const flttotal0 = toNonNegativeNumber(reported.flttotal0);
    let filterLifeLevel = 100;
    let filterChangeNeeded = false;
    if (fltsts0 !== undefined && flttotal0 !== undefined && flttotal0 > 0) {
        filterLifeLevel = Math.max(0, Math.min(100, Math.round((fltsts0 / flttotal0) * 100)));
        filterChangeNeeded = fltsts0 <= 0 || filterLifeLevel <= 5;
    }
    else if (fltsts0 !== undefined) {
        filterChangeNeeded = fltsts0 <= 0;
        filterLifeLevel = fltsts0 <= 0 ? 0 : 100;
    }
    const beepInfo = extractBeepState(reported, preferredBeepKey);
    const lightInfo = extractLightState(reported, preferredLightKey);
    return {
        active,
        isAuto,
        fanLevel,
        rotationSpeed,
        pm25,
        airQualityLevel,
        filterLifeLevel,
        filterChangeNeeded,
        filterHoursRemaining: fltsts0,
        filterHoursTotal: flttotal0,
        beepOn: beepInfo.value,
        beepKeyDetected: beepInfo.key,
        lightOn: lightInfo.value,
        lightKeyDetected: lightInfo.key,
        modelId: asOptionalString(reported.modelid),
        deviceType: asOptionalString(reported.type),
        swVersion: asOptionalString(reported.swversion),
        deviceId: asOptionalString(reported.DeviceId),
        deviceName: asOptionalString(reported.name),
        errorCode: toNonNegativeNumber(reported.err),
        hasExpectedAC0850Keys,
        unknownOnlyWarning,
    };
}
export function detectAutoModeValue(reported) {
    const mode = asOptionalString(reported.mode)?.toUpperCase();
    if (mode === 'AG' || mode === 'P' || mode === 'A') {
        return mode;
    }
    return 'AG';
}
export function buildPowerCommand(reported, on) {
    return {
        pwr: formatTypedBoolValue(reported.pwr, on),
    };
}
export function buildTargetModeCommand(reported, isAuto, lastManualFanLevel, learnedAutoMode = 'AG') {
    const cmd = {
        pwr: formatTypedBoolValue(reported.pwr, true),
    };
    const hasMode = 'mode' in reported;
    if (isAuto) {
        if (hasMode) {
            cmd.mode = learnedAutoMode;
        }
        else {
            cmd.om = 'a';
        }
        return cmd;
    }
    // Manuell: auf letzte bekannte oder Standard-Lüfterstufe wechseln
    if (hasMode) {
        cmd.mode = lastManualFanLevel === 's' ? 'S' : lastManualFanLevel === 't' ? 'T' : 'M';
    }
    cmd.om = lastManualFanLevel;
    return cmd;
}
export function buildFanSpeedCommand(reported, speedPercent) {
    if (speedPercent <= 0) {
        return buildPowerCommand(reported, false);
    }
    const fanLevel = speedPercentToFanLevel(speedPercent);
    const cmd = {
        pwr: formatTypedBoolValue(reported.pwr, true),
        om: fanLevel,
    };
    if ('mode' in reported) {
        cmd.mode = fanLevel === 's' ? 'S' : fanLevel === 't' ? 'T' : 'M';
    }
    return cmd;
}
export function buildBeepCommand(reported, on, preferredKey = 'auto') {
    const candidateOrder = preferredKey === 'auto' ? ['dtp', 'sound', 'beep'] : [preferredKey];
    const foundKey = candidateOrder.find((k) => k in reported);
    const resolvedKey = foundKey ?? (preferredKey === 'auto' ? 'dtp' : preferredKey);
    const existingValue = reported[resolvedKey];
    return {
        payload: {
            [resolvedKey]: formatTypedBoolValue(existingValue, on),
        },
        resolvedKey,
        supportedInStatus: foundKey !== undefined,
    };
}
export function buildLightCommand(reported, on, preferredKey = 'auto', brightnessPercent = 100) {
    const candidateOrder = preferredKey === 'auto' ? ['uil', 'aqil'] : [preferredKey];
    const foundKey = candidateOrder.find((k) => k in reported);
    const resolvedKey = foundKey ?? (preferredKey === 'auto' ? 'uil' : preferredKey);
    if (resolvedKey === 'aqil') {
        const clamped = Math.max(1, Math.min(100, Math.round(brightnessPercent)));
        return {
            payload: {
                aqil: on ? clamped : 0,
            },
            resolvedKey,
            supportedInStatus: foundKey !== undefined,
        };
    }
    return {
        payload: {
            uil: formatTypedBoolValue(reported.uil, on),
        },
        resolvedKey,
        supportedInStatus: foundKey !== undefined,
    };
}
function extractBeepState(reported, preferredKey) {
    const candidates = preferredKey === 'auto' ? ['dtp', 'sound', 'beep'] : [preferredKey];
    for (const key of candidates) {
        if (key in reported) {
            const parsed = parseBoolFlag(reported[key]);
            if (parsed !== undefined) {
                return { key, value: parsed };
            }
            // Falls dtp numerisch/string anders kodiert ist (z.B. '0' vs nicht-'0')
            if (typeof reported[key] === 'string' && reported[key] !== '') {
                return { key, value: reported[key] !== '0' };
            }
        }
    }
    return {};
}
function extractLightState(reported, preferredKey) {
    const candidates = preferredKey === 'auto' ? ['uil', 'aqil'] : [preferredKey];
    for (const key of candidates) {
        if (key in reported) {
            if (key === 'aqil') {
                const level = toNonNegativeNumber(reported.aqil);
                if (level !== undefined) {
                    return { key, value: level > 0 };
                }
            }
            else {
                const parsed = parseBoolFlag(reported.uil);
                if (parsed !== undefined) {
                    return { key, value: parsed };
                }
            }
        }
    }
    return {};
}
function toNonNegativeNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        return value;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const n = Number(value);
        if (Number.isFinite(n) && n >= 0) {
            return n;
        }
    }
    return undefined;
}
function asOptionalString(value) {
    if (typeof value === 'string' && value.trim() !== '') {
        return value.trim();
    }
    return undefined;
}
//# sourceMappingURL=ac0850Mapper.js.map