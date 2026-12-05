import type { Logger } from 'homebridge';
export interface DiscoveredDevice {
    host: string;
    port: number;
    name: string;
    modelId?: string;
    deviceId?: string;
}
export declare function buildCoapSyncProbePacket(messageId: number, token: Buffer): Buffer;
export declare function extractCoapPayload(packet: Buffer): string | null;
export declare function collectLocalSubnetTargets(): string[];
export declare function discoverPhilipsDevices(log: Pick<Logger, 'debug' | 'info' | 'warn' | 'error'>, timeoutMs: number, port?: number): Promise<DiscoveredDevice[]>;
//# sourceMappingURL=discovery.d.ts.map