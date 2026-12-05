import type {
  API,
  DynamicPlatformPlugin,
  Logger,
  PlatformAccessory,
  PlatformConfig,
} from 'homebridge';
import { discoverPhilipsDevices } from './discovery.js';
import { PhilipsAC0850Accessory } from './platformAccessory.js';
import {
  DEFAULT_COAP_PORT,
  DEFAULT_DEVICE_HOST,
  normalizeDeviceConfig,
  normalizePlatformSettings,
  PLATFORM_NAME,
  PLUGIN_NAME,
  type NormalizedDeviceConfig,
  type PhilipsPlatformConfig,
} from './settings.js';

export class PhilipsAC0850Platform implements DynamicPlatformPlugin {
  private readonly cachedAccessories = new Map<string, PlatformAccessory>();
  private readonly activeHandlers: PhilipsAC0850Accessory[] = [];
  private readonly typedConfig: PhilipsPlatformConfig;

  constructor(
    public readonly log: Logger,
    config: PlatformConfig,
    public readonly api: API,
  ) {
    this.typedConfig = config as PhilipsPlatformConfig;

    this.api.on('didFinishLaunching', () => {
      void this.initializeDevices();
    });

    this.api.on('shutdown', () => {
      for (const handler of this.activeHandlers) {
        handler.shutdown();
      }
      this.activeHandlers.length = 0;
    });
  }

  public configureAccessory(accessory: PlatformAccessory): void {
    this.log.debug(`Lade zwischengespeichertes Accessory: ${accessory.displayName} (${accessory.UUID})`);
    this.cachedAccessories.set(accessory.UUID, accessory);
  }

  private async initializeDevices(): Promise<void> {
    const settings = normalizePlatformSettings(this.typedConfig);
    const configured = (this.typedConfig.devices ?? []).map((d) => normalizeDeviceConfig(d));

    const deviceMap = new Map<string, NormalizedDeviceConfig>();
    for (const dev of configured) {
      deviceMap.set(`${dev.host}:${dev.port}`, dev);
    }

    if (deviceMap.size === 0 && !settings.enableDiscovery) {
      const fallback = normalizeDeviceConfig({
        name: 'Philips AC0850/11',
        host: DEFAULT_DEVICE_HOST,
        port: DEFAULT_COAP_PORT,
      });
      deviceMap.set(`${fallback.host}:${fallback.port}`, fallback);
      this.log.info(
        `Keine Geräte explizit konfiguriert – verwende Standard-Gerät ${fallback.host}:${fallback.port}.`,
      );
    }

    if (settings.enableDiscovery) {
      try {
        const discovered = await discoverPhilipsDevices(
          this.log,
          settings.discoveryTimeoutMs,
          DEFAULT_COAP_PORT,
        );
        for (const found of discovered) {
          const key = `${found.host}:${found.port}`;
          if (!deviceMap.has(key)) {
            deviceMap.set(
              key,
              normalizeDeviceConfig({
                name: found.name,
                host: found.host,
                port: found.port,
                serialNumber: found.deviceId,
              }),
            );
          }
        }
      } catch (error) {
        this.log.warn(
          `Netzwerk-Scan fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const activeUuids = new Set<string>();

    for (const device of deviceMap.values()) {
      const uuidSeed = `${PLUGIN_NAME}:${device.host}:${device.port}`;
      const uuid = this.api.hap.uuid.generate(uuidSeed);
      activeUuids.add(uuid);

      let accessory = this.cachedAccessories.get(uuid);
      if (accessory) {
        this.log.info(`Stelle Gerät wieder her: ${device.name} (${device.host}:${device.port})`);
        accessory.displayName = device.name;
        accessory.context.device = device;
        this.api.updatePlatformAccessories([accessory]);
      } else {
        this.log.info(`Registriere neues Gerät: ${device.name} (${device.host}:${device.port})`);
        accessory = new this.api.platformAccessory(device.name, uuid);
        accessory.context.device = device;
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      }

      const handler = new PhilipsAC0850Accessory(this.api, this.log, accessory, device, settings);
      this.activeHandlers.push(handler);
    }

    // Entferne veraltete Accessories aus dem Cache
    const toRemove: PlatformAccessory[] = [];
    for (const [uuid, accessory] of this.cachedAccessories.entries()) {
      if (!activeUuids.has(uuid)) {
        this.log.info(`Entferne nicht mehr konfiguriertes Accessory: ${accessory.displayName}`);
        toRemove.push(accessory);
      }
    }
    if (toRemove.length > 0) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, toRemove);
    }
  }
}
