declare module 'megajs' {
  import type { Readable } from 'stream';

  export interface MegaMutableFile {
    nodeId?: string;
    name: string | null;
    size?: number;
    directory: boolean;
    parent?: MegaMutableFile;
    children?: MegaMutableFile[];
    mkdir(name: string): Promise<MegaMutableFile>;
    upload(
      options: { name: string; size?: number },
      data?: Readable | Buffer
    ): { complete: Promise<MegaMutableFile> };
    download(options?: { start?: number; end?: number; returnCiphertext?: boolean }): Readable;
    delete(permanent?: boolean): Promise<void>;
  }

  export class Storage {
    ready: Promise<this>;
    root: MegaMutableFile;
    files: Record<string, MegaMutableFile>;
    constructor(options: { email: string; password: string; userAgent?: string; keepalive?: boolean });
    reload(force?: boolean): Promise<MegaMutableFile[]>;
    close(): Promise<void>;
  }
}
