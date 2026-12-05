import type { API, DynamicPlatformPlugin, Logger, PlatformAccessory, PlatformConfig } from 'homebridge';
export declare class PhilipsAC0850Platform implements DynamicPlatformPlugin {
    readonly log: Logger;
    readonly api: API;
    private readonly cachedAccessories;
    private readonly activeHandlers;
    private readonly typedConfig;
    constructor(log: Logger, config: PlatformConfig, api: API);
    configureAccessory(accessory: PlatformAccessory): void;
    private initializeDevices;
}
//# sourceMappingURL=platform.d.ts.map