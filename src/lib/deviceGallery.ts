// Persistent on-device gallery helper using IndexedDB.
// Supports optional File System Access API folder handles (Chrome/Edge desktop & supported Android builds)
// plus a fast local cache of recently picked/captured photos and videos so the gallery grid works everywhere.

const DB_NAME = 'nanogram-device-gallery';
const DB_VERSION = 1;
const STORE_HANDLES = 'handles';
const STORE_RECENT = 'recent_media';
const DIR_HANDLE_KEY = 'primary_media_folder';
const MAX_RECENT_ITEMS = 48;

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'avif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', '3gp', '3g2', 'avi', 'ogv', 'mpeg', 'mpg', 'ts']);

export interface DeviceGalleryItem {
  id: string;
  name: string;
  kind: 'image' | 'video';
  mime: string;
  size: number;
  lastModified: number;
  source: 'folder' | 'recent';
  previewUrl: string;
  getFile: () => Promise<File>;
}

interface StoredRecentRecord {
  id: string;
  name: string;
  kind: 'image' | 'video';
  mime: string;
  size: number;
  lastModified: number;
  savedAt: number;
  blob: Blob;
}

interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;
}

interface PermissionCapableHandle {
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  values?: () => AsyncIterable<FileSystemHandle>;
}

function openGalleryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_HANDLES)) {
          db.createObjectStore(STORE_HANDLES);
        }
        if (!db.objectStoreNames.contains(STORE_RECENT)) {
          db.createObjectStore(STORE_RECENT, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function isFolderAccessSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof (window as DirectoryPickerWindow).showDirectoryPicker === 'function';
}

function getFileExtension(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function classifyMediaFile(name: string, mime = ''): { kind: 'image' | 'video'; mime: string } | null {
  const lowerMime = mime.toLowerCase();
  if (lowerMime.startsWith('image/')) return { kind: 'image', mime: lowerMime };
  if (lowerMime.startsWith('video/')) return { kind: 'video', mime: lowerMime };
  const ext = getFileExtension(name);
  if (IMAGE_EXTS.has(ext)) {
    const inferred = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    return { kind: 'image', mime: inferred };
  }
  if (VIDEO_EXTS.has(ext)) {
    const inferred = ext === 'mov' ? 'video/quicktime' : `video/${ext}`;
    return { kind: 'video', mime: inferred };
  }
  return null;
}

async function getSavedDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const db = await openGalleryDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_HANDLES).get(DIR_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveDirectoryHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
  const db = await openGalleryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_HANDLES, 'readwrite');
      const store = tx.objectStore(STORE_HANDLES);
      if (handle) {
        store.put(handle, DIR_HANDLE_KEY);
      } else {
        store.delete(DIR_HANDLE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export interface DeviceGalleryStatus {
  folderSupported: boolean;
  hasFolder: boolean;
  folderName: string;
  permission: 'granted' | 'prompt' | 'denied' | 'unavailable';
  recentCount: number;
}

export async function getDeviceGalleryStatus(): Promise<DeviceGalleryStatus> {
  const folderSupported = isFolderAccessSupported();
  const handle = await getSavedDirectoryHandle();
  let permission: DeviceGalleryStatus['permission'] = folderSupported ? 'prompt' : 'unavailable';

  if (handle) {
    const permHandle = handle as unknown as PermissionCapableHandle;
    if (permHandle.queryPermission) {
      try {
        permission = await permHandle.queryPermission({ mode: 'read' });
      } catch {
        permission = 'prompt';
      }
    } else {
      permission = 'granted';
    }
  }

  const recentRecords = await readRecentRecords();
  return {
    folderSupported,
    hasFolder: Boolean(handle),
    folderName: handle?.name || '',
    permission,
    recentCount: recentRecords.length,
  };
}

export async function requestDeviceGalleryAccess(): Promise<{
  ok: boolean;
  folderName?: string;
  error?: string;
}> {
  if (!isFolderAccessSupported()) {
    return {
      ok: false,
      error: 'Direct folder access is unavailable on this browser. Nanogram will use your photo library picker and remember recent media automatically.',
    };
  }
  try {
    const picker = (window as DirectoryPickerWindow).showDirectoryPicker!;
    const handle = await picker({ mode: 'read', id: 'nanogram-media-gallery' });
    const permHandle = handle as unknown as PermissionCapableHandle;
    if (permHandle.requestPermission) {
      const state = await permHandle.requestPermission({ mode: 'read' });
      if (state !== 'granted') {
        return { ok: false, error: 'Folder permission was not granted.' };
      }
    }
    await saveDirectoryHandle(handle);
    return { ok: true, folderName: handle.name };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: '' };
    }
    return { ok: false, error: 'Could not open folder picker on this device.' };
  }
}

export async function reauthorizeSavedGalleryFolder(): Promise<boolean> {
  const handle = await getSavedDirectoryHandle();
  if (!handle) return false;
  const permHandle = handle as unknown as PermissionCapableHandle;
  if (!permHandle.requestPermission) return true;
  try {
    const res = await permHandle.requestPermission({ mode: 'read' });
    return res === 'granted';
  } catch {
    return false;
  }
}

export async function disconnectDeviceGallery(): Promise<void> {
  await saveDirectoryHandle(null);
}

async function readRecentRecords(): Promise<StoredRecentRecord[]> {
  const db = await openGalleryDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_RECENT, 'readonly');
      const req = tx.objectStore(STORE_RECENT).getAll();
      req.onsuccess = () => {
        const list = ((req.result as StoredRecentRecord[]) || []).sort(
          (a, b) => (b.savedAt || b.lastModified) - (a.savedAt || a.lastModified)
        );
        resolve(list);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function rememberPickedFiles(files: File[]): Promise<void> {
  if (!files.length) return;
  const db = await openGalleryDb();
  if (!db) return;

  const existing = await readRecentRecords();
  const now = Date.now();

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RECENT, 'readwrite');
      const store = tx.objectStore(STORE_RECENT);

      for (const file of files) {
        // Skip oversized videos (>25MB) so IndexedDB stays snappy on mobile devices
        if (file.size > 25 * 1024 * 1024) continue;
        const info = classifyMediaFile(file.name, file.type);
        if (!info) continue;
        const id = `${file.name}-${file.size}-${file.lastModified}`;
        const record: StoredRecentRecord = {
          id,
          name: file.name,
          kind: info.kind,
          mime: info.mime,
          size: file.size,
          lastModified: file.lastModified || now,
          savedAt: now,
          blob: file,
        };
        store.put(record);
      }

      // Prune oldest items beyond cap
      if (existing.length > MAX_RECENT_ITEMS) {
        existing.slice(MAX_RECENT_ITEMS).forEach((old) => store.delete(old.id));
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearRememberedDeviceMedia(): Promise<void> {
  const db = await openGalleryDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RECENT, 'readwrite');
      tx.objectStore(STORE_RECENT).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadDeviceGalleryItems(maxItems = 60): Promise<{
  items: DeviceGalleryItem[];
  folderName: string;
  needsPermissionPrompt: boolean;
}> {
  const items: DeviceGalleryItem[] = [];
  let folderName = '';
  let needsPermissionPrompt = false;

  // 1) Read from connected device folder if granted
  const handle = await getSavedDirectoryHandle();
  if (handle) {
    folderName = handle.name;
    const permHandle = handle as unknown as PermissionCapableHandle;
    let granted = true;
    if (permHandle.queryPermission) {
      try {
        granted = (await permHandle.queryPermission({ mode: 'read' })) === 'granted';
      } catch {
        granted = false;
      }
    }

    if (!granted) {
      needsPermissionPrompt = true;
    } else if (permHandle.values) {
      const folderFiles: Array<{ file: File; kind: 'image' | 'video'; mime: string }> = [];
      try {
        for await (const entry of permHandle.values()) {
          if (entry.kind !== 'file') continue;
          const info = classifyMediaFile(entry.name);
          if (!info) continue;
          try {
            const fileHandle = entry as FileSystemFileHandle;
            const file = await fileHandle.getFile();
            folderFiles.push({ file, kind: info.kind, mime: file.type || info.mime });
            if (folderFiles.length >= maxItems * 2) break;
          } catch {
            // skip unreadable entry
          }
        }
      } catch {
        needsPermissionPrompt = true;
      }

      folderFiles
        .sort((a, b) => (b.file.lastModified || 0) - (a.file.lastModified || 0))
        .slice(0, maxItems)
        .forEach(({ file, kind, mime }) => {
          const previewUrl = URL.createObjectURL(file);
          items.push({
            id: `folder:${file.name}-${file.size}-${file.lastModified}`,
            name: file.name,
            kind,
            mime,
            size: file.size,
            lastModified: file.lastModified || 0,
            source: 'folder',
            previewUrl,
            getFile: async () => file,
          });
        });
    }
  }

  // 2) Append remembered recent media (deduplicated by name/size/lastModified)
  const seenKeys = new Set(items.map((it) => `${it.name}-${it.size}-${it.lastModified}`));
  const recent = await readRecentRecords();
  for (const rec of recent) {
    const key = `${rec.name}-${rec.size}-${rec.lastModified}`;
    if (seenKeys.has(key)) continue;
    const previewUrl = URL.createObjectURL(rec.blob);
    items.push({
      id: `recent:${rec.id}`,
      name: rec.name,
      kind: rec.kind,
      mime: rec.mime,
      size: rec.size,
      lastModified: rec.lastModified,
      source: 'recent',
      previewUrl,
      getFile: async () =>
        rec.blob instanceof File
          ? rec.blob
          : new File([rec.blob], rec.name, { type: rec.mime, lastModified: rec.lastModified }),
    });
    if (items.length >= maxItems) break;
  }

  items.sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
  return { items, folderName, needsPermissionPrompt };
}
