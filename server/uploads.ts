import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import { UPLOAD_SUBDIRS, ensureDirectories } from './config.ts';

ensureDirectories();

const IMAGE_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/x-png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/avif': '.avif',
};

const VIDEO_MIME_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/x-mp4': '.mp4',
  'video/mpeg4': '.mp4',
  'application/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'video/x-quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/m4v': '.m4v',
  'video/x-matroska': '.mkv',
  'video/matroska': '.mkv',
  'application/x-matroska': '.mkv',
  'video/3gpp': '.3gp',
  'video/3gpp2': '.3g2',
  'video/x-msvideo': '.avi',
  'video/avi': '.avi',
  'video/msvideo': '.avi',
  'video/ogg': '.ogv',
  'video/mpeg': '.mpeg',
  'video/mp2t': '.ts',
};

const IMAGE_EXT_SET = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.avif']);
const VIDEO_EXT_SET = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.m4v',
  '.mkv',
  '.3gp',
  '.3g2',
  '.avi',
  '.ogv',
  '.mpeg',
  '.mpg',
  '.ts',
]);

const AUDIO_MIME_EXT: Record<string, string> = {
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/mp4a-latm': '.m4a',
  'audio/aac': '.aac',
  'audio/x-aac': '.aac',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/ogg': '.ogg',
  'audio/x-ogg': '.ogg',
  'audio/opus': '.ogg',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/webm': '.webm',
  'audio/3gpp': '.3gp',
  'audio/3gpp2': '.3g2',
  'audio/flac': '.flac',
};

export type UploadBucket = keyof typeof UPLOAD_SUBDIRS;

function normalizeMime(rawMime: string): string {
  return String(rawMime || '').split(';', 1)[0].trim().toLowerCase();
}

function resolveAllowedExtension(
  mime: string,
  originalname: string,
  allowedMimes: Record<string, string>,
  options: { allowVideo: boolean; allowAudio: boolean; audioOnly: boolean }
): string | null {
  if (allowedMimes[mime]) return allowedMimes[mime];

  const origExt = path.extname(originalname || '').toLowerCase();
  const isGenericMime = !mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream';

  if (options.audioOnly) {
    if (['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.webm', '.flac'].includes(origExt)) {
      return origExt;
    }
    return null;
  }

  if (options.allowAudio && (originalname || '').startsWith('voice-message')) {
    return ['.wav', '.m4a', '.ogg', '.mp3', '.aac', '.webm'].includes(origExt) ? origExt : '.wav';
  }

  if (mime.startsWith('image/') || (isGenericMime && IMAGE_EXT_SET.has(origExt))) {
    return IMAGE_EXT_SET.has(origExt) ? (origExt === '.jpeg' ? '.jpg' : origExt) : '.jpg';
  }

  if (options.allowVideo && (mime.startsWith('video/') || (isGenericMime && VIDEO_EXT_SET.has(origExt)))) {
    return VIDEO_EXT_SET.has(origExt) ? origExt : '.mp4';
  }

  // Some mobile browsers tag video uploads with image/video extension mismatch or generic video/*
  if (options.allowVideo && VIDEO_EXT_SET.has(origExt)) {
    return origExt;
  }
  if (IMAGE_EXT_SET.has(origExt)) {
    return origExt === '.jpeg' ? '.jpg' : origExt;
  }

  return null;
}

function createUploader(
  bucket: UploadBucket,
  allowVideo: boolean,
  maxBytes: number,
  allowAudio = false,
  audioOnly = false
) {
  const allowedMimes = audioOnly
    ? { ...AUDIO_MIME_EXT }
    : allowVideo
      ? { ...IMAGE_MIME_EXT, ...VIDEO_MIME_EXT, ...(allowAudio ? AUDIO_MIME_EXT : {}) }
      : IMAGE_MIME_EXT;

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureDirectories();
      cb(null, UPLOAD_SUBDIRS[bucket]);
    },
    filename: (_req, file, cb) => {
      const mime = normalizeMime(file.mimetype);
      const ext = resolveAllowedExtension(mime, file.originalname || '', allowedMimes, {
        allowVideo,
        allowAudio,
        audioOnly,
      });
      if (!ext) {
        cb(new Error('Unsupported file format'), '');
        return;
      }
      const uniqueName = `${Date.now()}-${crypto.randomBytes(12).toString('hex')}${ext}`;
      cb(null, path.basename(uniqueName));
    },
  });

  return multer({
    storage,
    limits: { fileSize: maxBytes },
    fileFilter: (_req, file, cb) => {
      const mime = normalizeMime(file.mimetype);
      const ext = resolveAllowedExtension(mime, file.originalname || '', allowedMimes, {
        allowVideo,
        allowAudio,
        audioOnly,
      });
      if (ext) {
        cb(null, true);
      } else {
        cb(
          new Error(
            audioOnly
              ? 'Only audio files (MP3, M4A, AAC, OGG, WAV, WEBM, FLAC) are allowed.'
              : allowAudio
                ? 'Only images, videos (MP4/WEBM/MOV/MKV/M4V/3GP), and voice/audio files are allowed.'
                : allowVideo
                  ? 'Only images (JPG, PNG, WEBP, GIF, HEIC) and videos (MP4, MOV, WEBM, MKV, M4V, 3GP) are allowed.'
                  : 'Only JPG, PNG, WEBP, or GIF images are allowed.'
          )
        );
      }
    },
  });
}

export const uploadAvatar = createUploader('avatars', false, 10 * 1024 * 1024);
export const uploadMessageMedia = createUploader('messages', true, 80 * 1024 * 1024, true);
export const uploadPostMedia = createUploader('posts', true, 80 * 1024 * 1024);
export const uploadChronicleMedia = createUploader('chronicles', true, 100 * 1024 * 1024);
export const uploadInsightMedia = createUploader('insights', true, 100 * 1024 * 1024);
export const uploadAudioTrack = createUploader('audio', false, 25 * 1024 * 1024, true, true);
export const uploadBadgeScreenshot = createUploader('badges', false, 10 * 1024 * 1024);

export function getMediaKindFromMime(mime: string, filenameOrExt = ''): 'image' | 'video' | 'audio' {
  const cleanMime = normalizeMime(mime);
  if (cleanMime.startsWith('video/') || cleanMime === 'application/mp4' || cleanMime === 'application/x-matroska') {
    return 'video';
  }
  if (cleanMime.startsWith('audio/')) return 'audio';
  const ext = path.extname(filenameOrExt || '').toLowerCase();
  if (VIDEO_EXT_SET.has(ext)) return 'video';
  return 'image';
}

export function getPublicUploadUrl(bucket: UploadBucket, filename: string): string {
  return `/uploads/${bucket}/${path.basename(filename)}`;
}
