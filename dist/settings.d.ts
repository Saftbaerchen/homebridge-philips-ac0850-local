import type { PlatformConfig } from 'homebridge';
export declare const PLATFORM_NAME = "PhilipsAC0850Local";
export declare const PLUGIN_NAME = "homebridge-philips-ac0850-local";
export type PollingStrategy = 'polling' | 'hybrid' | 'observe';
export type BeepKeyOption = 'auto' | 'dtp' | 'sound' | 'beep';
export type LightKeyOption = 'auto' | 'uil' | 'aqil';
export type CoapTransport = 'coap' | 'coaps';
export interface DeviceConfig {
    name: string;
    host: string;
    port?: number;
    serialNumber?: string;
    enableFilterMaintenance?: boolean;
    enableBeepSwitch?: boolean;
    beepKey?: BeepKeyOption;
    enableLightSwitch?: boolean;
    lightKey?: LightKeyOption;
    lightBrightness?: number;
    transport?: CoapTransport;
    dtlsIdentity?: string;
    dtlsPsk?: string;
}
export interface NormalizedDeviceConfig {
    name: string;
    host: string;
    port: number;
    serialNumber?: string;
    enableFilterMaintenance: boolean;
    enableBeepSwitch: boolean;
    beepKey: BeepKeyOption;
    enableLightSwitch: boolean;
    lightKey: LightKeyOption;
    lightBrightness: number;
    transport: CoapTransport;
    dtlsIdentity?: string;
    dtlsPsk?: string;
}
export interface PhilipsPlatformConfig extends PlatformConfig {
    name: string;
    devices?: DeviceConfig[];
    pollingStrategy?: PollingStrategy;
    pollInterval?: number;
    coapTimeout?: number;
    maxConsecutiveFailures?: number;
    reconnectBackoffMax?: number;
    enableDiscovery?: boolean;
    discoveryTimeout?: number;
    debugRawJson?: boolean;
}
export interface NormalizedPlatformSettings {
    pollingStrategy: PollingStrategy;
    pollIntervalSeconds: number;
    coapTimeoutMs: number;
    maxConsecutiveFailures: number;
    reconnectBackoffMaxSeconds: number;
    enableDiscovery: boolean;
    discoveryTimeoutMs: number;
    debugRawJson: boolean;
}
export declare const DEFAULT_DEVICE_HOST = "192.168.178.39";
export declare const DEFAULT_COAP_PORT = 5683;
export declare const DEFAULT_POLL_INTERVAL_SECONDS = 12;
export declare const DEFAULT_COAP_TIMEOUT_MS = 5000;
export declare const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;
export declare const DEFAULT_RECONNECT_BACKOFF_MAX_SECONDS = 60;
export declare const DEFAULT_DISCOVERY_TIMEOUT_MS = 4000;
export declare function normalizePlatformSettings(config: PhilipsPlatformConfig): NormalizedPlatformSettings;
export declare function normalizeDeviceConfig(device: DeviceConfig): NormalizedDeviceConfig;
//# sourceMappingURL=settings.d.ts.map