declare module 'jszip/lib/zipEntries.js' {
  interface ZipEntryRecord {
    fileNameStr: string;
    dir: boolean;
    compressedSize: number;
    uncompressedSize: number;
    decompressed: {
      compressedContent: Uint8Array | string;
      compression: { magic: string };
    };
  }

  export default class ZipEntries {
    constructor(options: { decodeFileName: (data: Uint8Array) => string });
    files: ZipEntryRecord[];
    load(data: Uint8Array): void;
  }
}
