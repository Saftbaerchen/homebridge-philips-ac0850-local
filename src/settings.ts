import type { PlatformConfig } from 'homebridge';

export const PLATFORM_NAME = 'PhilipsAC0850Local';
export const PLUGIN_NAME = 'homebridge-philips-ac0850-local';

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

export const DEFAULT_DEVICE_HOST = '192.168.178.39';
export const DEFAULT_COAP_PORT = 5683;
export const DEFAULT_POLL_INTERVAL_SECONDS = 12;
export const DEFAULT_COAP_TIMEOUT_MS = 5000;
export const DEFAULT_MAX_CONSECUTIVE_FAILURES = 3;
export const DEFAULT_RECONNECT_BACKOFF_MAX_SECONDS = 60;
export const DEFAULT_DISCOVERY_TIMEOUT_MS = 4000;

export function normalizePlatformSettings(config: PhilipsPlatformConfig): NormalizedPlatformSettings {
  const strategy = config.pollingStrategy;
  const pollingStrategy: PollingStrategy =
    strategy === 'hybrid' || strategy === 'observe' || strategy === 'polling'
      ? strategy
      : 'polling';

  return {
    pollingStrategy,
    pollIntervalSeconds: clampInt(config.pollInterval, 5, 300, DEFAULT_POLL_INTERVAL_SECONDS),
    coapTimeoutMs: clampInt(config.coapTimeout, 1000, 30000, DEFAULT_COAP_TIMEOUT_MS),
    maxConsecutiveFailures: clampInt(config.maxConsecutiveFailures, 1, 20, DEFAULT_MAX_CONSECUTIVE_FAILURES),
    reconnectBackoffMaxSeconds: clampInt(
      config.reconnectBackoffMax,
      10,
      600,
      DEFAULT_RECONNECT_BACKOFF_MAX_SECONDS,
    ),
    enableDiscovery: config.enableDiscovery === true,
    discoveryTimeoutMs: clampInt(config.discoveryTimeout, 1000, 15000, DEFAULT_DISCOVERY_TIMEOUT_MS),
    debugRawJson: config.debugRawJson === true,
  };
}

export function normalizeDeviceConfig(device: DeviceConfig): NormalizedDeviceConfig {
  return {
    name: device.name?.trim() || 'Philips AC0850/11',
    host: device.host?.trim() || DEFAULT_DEVICE_HOST,
    port: clampInt(device.port, 1, 65535, DEFAULT_COAP_PORT),
    serialNumber: device.serialNumber?.trim() || undefined,
    enableFilterMaintenance: device.enableFilterMaintenance !== false,
    enableBeepSwitch: device.enableBeepSwitch === true,
    beepKey:
      device.beepKey === 'dtp' || device.beepKey === 'sound' || device.beepKey === 'beep'
        ? device.beepKey
        : 'auto',
    enableLightSwitch: device.enableLightSwitch === true,
    lightKey:
      device.lightKey === 'uil' || device.lightKey === 'aqil' ? device.lightKey : 'auto',
    lightBrightness: clampInt(device.lightBrightness, 1, 100, 100),
    transport: device.transport === 'coaps' ? 'coaps' : 'coap',
    dtlsIdentity: device.dtlsIdentity?.trim() || undefined,
    dtlsPsk: device.dtlsPsk?.trim() || undefined,
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  const rounded = Math.round(value);
  return Math.max(min, Math.min(max, rounded));
}
