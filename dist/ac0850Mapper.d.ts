import type { BeepKeyOption, LightKeyOption } from './settings.js';
export type AC0850RawStatus = Record<string, unknown>;
export type AC0850FanLevel = 's' | '1' | '2' | 't';
export interface MappedAC0850State {
    active: boolean;
    isAuto: boolean;
    fanLevel: AC0850FanLevel;
    rotationSpeed: number;
    pm25: number;
    airQualityLevel: 1 | 2 | 3 | 4 | 5;
    filterLifeLevel: number;
    filterChangeNeeded: boolean;
    filterHoursRemaining?: number;
    filterHoursTotal?: number;
    beepOn?: boolean;
    beepKeyDetected?: 'dtp' | 'sound' | 'beep';
    lightOn?: boolean;
    lightKeyDetected?: 'uil' | 'aqil';
    modelId?: string;
    deviceType?: string;
    swVersion?: string;
    deviceId?: string;
    deviceName?: string;
    errorCode?: number;
    hasExpectedAC0850Keys: boolean;
    unknownOnlyWarning?: string;
}
export interface OptionalCommandPlan {
    payload: Record<string, unknown>;
    resolvedKey: string;
    supportedInStatus: boolean;
}
export declare function unwrapStatusEnvelope(rawEnvelope: Record<string, unknown>): AC0850RawStatus;
export declare function parseBoolFlag(value: unknown): boolean | undefined;
export declare function formatTypedBoolValue(existingSample: unknown, target: boolean): string | number | boolean;
export declare function speedPercentToFanLevel(speedPercent: number): AC0850FanLevel;
export declare function fanLevelToSpeedPercent(level: AC0850FanLevel): number;
export declare function pm25ToHomeKitAirQuality(pm25: number): 1 | 2 | 3 | 4 | 5;
export declare function mapAC0850Status(reported: AC0850RawStatus, preferredBeepKey?: BeepKeyOption, preferredLightKey?: LightKeyOption): MappedAC0850State;
export declare function detectAutoModeValue(reported: AC0850RawStatus): string;
export declare function buildPowerCommand(reported: AC0850RawStatus, on: boolean): Record<string, unknown>;
export declare function buildTargetModeCommand(reported: AC0850RawStatus, isAuto: boolean, lastManualFanLevel: AC0850FanLevel, learnedAutoMode?: string): Record<string, unknown>;
export declare function buildFanSpeedCommand(reported: AC0850RawStatus, speedPercent: number): Record<string, unknown>;
export declare function buildBeepCommand(reported: AC0850RawStatus, on: boolean, preferredKey?: BeepKeyOption): OptionalCommandPlan;
export declare function buildLightCommand(reported: AC0850RawStatus, on: boolean, preferredKey?: LightKeyOption, brightnessPercent?: number): OptionalCommandPlan;
//# sourceMappingURL=ac0850Mapper.d.ts.map