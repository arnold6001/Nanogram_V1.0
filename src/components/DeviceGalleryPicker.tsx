import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, Check, Film, FolderOpen, ImagePlus, Plus } from 'lucide-react';
import {
  isFolderAccessSupported,
  loadDeviceGalleryItems,
  reauthorizeSavedGalleryFolder,
  rememberPickedFiles,
  requestDeviceGalleryAccess,
  type DeviceGalleryItem,
} from '../lib/deviceGallery';

interface DeviceGalleryPickerProps {
  multiple: boolean;
  maxSelection?: number;
  modeLabel: string;
  onSelectFiles: (files: File[]) => void;
  onOpenCamera: () => void;
}

export function DeviceGalleryPicker({
  multiple,
  maxSelection = 6,
  modeLabel,
  onSelectFiles,
  onOpenCamera,
}: DeviceGalleryPickerProps) {
  const [items, setItems] = useState<DeviceGalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>('all');
  const [folderName, setFolderName] = useState('');
  const [needsPermission, setNeedsPermission] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [multiMode, setMultiMode] = useState(false);
  const [hint, setHint] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);

  const revokeAll = () => {
    objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    objectUrlsRef.current = [];
  };

  const refreshGallery = useCallback(async () => {
    setLoading(true);
    try {
      const result = await loadDeviceGalleryItems(60);
      revokeAll();
      objectUrlsRef.current = result.items.map((i) => i.previewUrl);
      setItems(result.items);
      setFolderName(result.folderName);
      setNeedsPermission(result.needsPermissionPrompt);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshGallery();
    return () => revokeAll();
  }, [refreshGallery]);

  const handleOpenSystemPicker = () => {
    inputRef.current?.click();
  };

  const handleSystemPicked = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (!picked.length) return;
    void rememberPickedFiles(picked);
    onSelectFiles(multiple ? picked.slice(0, maxSelection) : [picked[0]]);
  };

  const handleConnectFolder = async () => {
    setHint('');
    if (needsPermission) {
      const ok = await reauthorizeSavedGalleryFolder();
      if (ok) {
        await refreshGallery();
        return;
      }
    }
    const res = await requestDeviceGalleryAccess();
    if (res.ok) {
      await refreshGallery();
    } else if (res.error) {
      setHint(res.error);
      // Gracefully fall back to direct visual photo library picker
      handleOpenSystemPicker();
    }
  };

  const handleTileTap = async (item: DeviceGalleryItem) => {
    if (multiple && multiMode) {
      setSelectedIds((prev) => {
        if (prev.includes(item.id)) return prev.filter((id) => id !== item.id);
        if (prev.length >= maxSelection) return prev;
        return [...prev, item.id];
      });
      return;
    }
    const file = await item.getFile();
    onSelectFiles([file]);
  };

  const handleConfirmMulti = async () => {
    const chosen = selectedIds
      .map((id) => items.find((i) => i.id === id))
      .filter((x): x is DeviceGalleryItem => Boolean(x));
    if (!chosen.length) return;
    const files = await Promise.all(chosen.map((c) => c.getFile()));
    onSelectFiles(files);
  };

  const filteredItems = items.filter((item) => filter === 'all' || item.kind === filter);
  const folderSupported = isFolderAccessSupported();

  return (
    <div className="rounded-2xl border ng-border overflow-hidden" style={{ backgroundColor: 'var(--ng-surface-alt)' }}>
      {/* Direct photo/video picker input — NO capture attribute so mobile opens the visual photo grid directly */}
      <input
        ref={inputRef}
        type="file"
        multiple={multiple}
        accept="image/*,video/*"
        onChange={(e) => void handleSystemPicked(e)}
        className="sr-only"
      />

      {/* Top toolbar */}
      <div className="px-3 py-2.5 border-b ng-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {([
            { id: 'all', label: 'All' },
            { id: 'image', label: 'Photos' },
            { id: 'video', label: 'Videos' },
          ] as const).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors"
                style={{
                  backgroundColor: active ? 'var(--ng-surface)' : 'transparent',
                  color: active ? 'var(--ng-text)' : 'var(--ng-text-muted)',
                  boxShadow: active ? 'var(--ng-shadow)' : 'none',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {multiple && items.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMultiMode((v) => !v);
                setSelectedIds([]);
              }}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border ng-border transition-colors"
              style={{
                backgroundColor: multiMode ? 'var(--ng-brand-blue)' : 'var(--ng-surface)',
                color: multiMode ? '#ffffff' : 'var(--ng-text)',
                borderColor: multiMode ? 'var(--ng-brand-blue)' : 'var(--ng-border)',
              }}
            >
              {multiMode ? `Selected (${selectedIds.length}/${maxSelection})` : 'Select multiple'}
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenSystemPicker}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold ng-surface border ng-border hover:opacity-85"
            title="Open device photo library"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Gallery</span>
          </button>
        </div>
      </div>

      {/* Connected folder banner or gentle one-tap access prompt */}
      {needsPermission && folderName ? (
        <button
          type="button"
          onClick={() => void handleConnectFolder()}
          className="w-full px-3 py-2 border-b ng-border flex items-center justify-between text-xs hover:opacity-90"
          style={{ backgroundColor: 'var(--ng-surface)', color: 'var(--ng-brand-blue)' }}
        >
          <span className="inline-flex items-center gap-1.5 font-semibold truncate">
            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
            Allow access to "{folderName}" to show your latest media
          </span>
          <span className="font-bold shrink-0 ml-2">Allow</span>
        </button>
      ) : null}

      {hint && (
        <div className="px-3 py-2 border-b ng-border text-[11px] ng-muted">
          {hint}
        </div>
      )}

      {/* Visual 3-column photo & video grid */}
      <div className="max-h-[290px] overflow-y-auto p-1.5">
        {loading ? (
          <div className="grid grid-cols-3 gap-1">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="aspect-square rounded-lg bg-black/10 dark:bg-white/5 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1">
            {/* Tile 1: Quick Camera */}
            <button
              type="button"
              onClick={onOpenCamera}
              className="aspect-square rounded-lg border ng-border flex flex-col items-center justify-center gap-1.5 hover:opacity-90 transition-opacity"
              style={{ backgroundColor: 'var(--ng-surface)' }}
            >
              <Camera className="w-6 h-6 ng-muted" />
              <span className="text-[11px] font-semibold">Camera</span>
            </button>

            {/* Tile 2: Direct device photos/videos tile */}
            <button
              type="button"
              onClick={handleOpenSystemPicker}
              className="aspect-square rounded-lg border border-dashed ng-border flex flex-col items-center justify-center gap-1.5 hover:opacity-90 transition-opacity px-1 text-center"
              style={{ backgroundColor: 'var(--ng-surface)' }}
            >
              <ImagePlus className="w-6 h-6" style={{ color: 'var(--ng-brand-blue)' }} />
              <span className="text-[11px] font-semibold leading-tight">Pick photos &amp; videos</span>
            </button>

            {/* Optional Folder Connect tile if supported and not yet linked */}
            {folderSupported && !folderName && (
              <button
                type="button"
                onClick={() => void handleConnectFolder()}
                className="aspect-square rounded-lg border ng-border flex flex-col items-center justify-center gap-1.5 hover:opacity-90 transition-opacity px-1 text-center"
                style={{ backgroundColor: 'var(--ng-surface)' }}
              >
                <FolderOpen className="w-6 h-6 ng-muted" />
                <span className="text-[10px] font-semibold leading-tight ng-muted">Show full folder</span>
              </button>
            )}

            {/* Instant gallery thumbnails */}
            {filteredItems.map((item) => {
              const selIdx = selectedIds.indexOf(item.id);
              const isSelected = selIdx >= 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleTileTap(item)}
                  className="relative aspect-square rounded-lg overflow-hidden bg-black/20 group focus:outline-none"
                  style={{
                    boxShadow: isSelected ? 'inset 0 0 0 3px var(--ng-brand-blue)' : 'none',
                  }}
                >
                  {item.kind === 'video' ? (
                    <video
                      src={item.previewUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
                    />
                  )}

                  {item.kind === 'video' && (
                    <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white inline-flex items-center gap-0.5 text-[9px] font-semibold">
                      <Film className="w-2.5 h-2.5" />
                      VIDEO
                    </span>
                  )}

                  {multiple && multiMode && (
                    <span
                      className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full border-2 border-white flex items-center justify-center text-[10px] font-bold shadow"
                      style={{
                        backgroundColor: isSelected ? 'var(--ng-brand-blue)' : 'rgba(0,0,0,0.45)',
                        color: '#ffffff',
                      }}
                    >
                      {isSelected ? selIdx + 1 : ''}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {!loading && filteredItems.length === 0 && (
          <p className="text-[11px] ng-muted text-center px-3 pt-3 pb-2">
            {folderName
              ? `No ${filter === 'all' ? 'photos or videos' : `${filter}s`} found in "${folderName}".`
              : `Tap "Pick photos & videos" above to open your gallery for this ${modeLabel}. Recent items stay right here for one-tap posting.`}
          </p>
        )}
      </div>

      {multiple && multiMode && selectedIds.length > 0 && (
        <div className="px-3 py-2 border-t ng-border flex items-center justify-between" style={{ backgroundColor: 'var(--ng-surface)' }}>
          <span className="text-xs font-semibold">
            {selectedIds.length} item{selectedIds.length === 1 ? '' : 's'} selected
          </span>
          <button
            type="button"
            onClick={() => void handleConfirmMulti()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold ng-btn-primary"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Use selected</span>
          </button>
        </div>
      )}
    </div>
  );
}
