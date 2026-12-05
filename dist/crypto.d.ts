export declare class PayloadDecryptError extends Error {
    constructor(message: string);
}
export declare function generateRandomClientKey(): string;
export declare function incrementClientKey(hexKey: string): string;
export declare function deriveAesKeyAndIv(hexKey: string): {
    key: Buffer;
    iv: Buffer;
};
export declare function encryptPayload(payload: Record<string, unknown>, currentClientKey: string): {
    nextClientKey: string;
    encrypted: string;
};
export declare function decryptPayload(raw: Buffer | string): Record<string, unknown>;
//# sourceMappingURL=crypto.d.ts.map