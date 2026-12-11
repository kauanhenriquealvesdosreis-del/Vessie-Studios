/// <reference types="vite/client" />

interface Navigator {
  gpu?: any;
  storage: StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle>; persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> };
}

interface StorageManager {
  estimate(): Promise<{ usage?: number; quota?: number }>;
}

declare namespace globalThis {
  var vessie: any;
}
