import crypto from 'crypto';
import multer from 'multer';
import path from 'path';
import { UPLOAD_SUBDIRS, ensureDirectories } from './config.ts';

ensureDirectories();

const IMAGE_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const VIDEO_MIME_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
};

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
      let ext = allowedMimes[mime];
      if (!ext && (allowAudio || audioOnly) && (file.originalname || '').startsWith('voice-message')) {
        ext = '.webm';
      }
      if (!ext && audioOnly) {
        const origExt = path.extname(file.originalname || '').toLowerCase();
        if (['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.webm', '.flac'].includes(origExt)) {
          ext = origExt;
        }
      }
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
      const origExt = path.extname(file.originalname || '').toLowerCase();
      const hasValidAudioExt =
        audioOnly && ['.mp3', '.m4a', '.aac', '.ogg', '.wav', '.webm', '.flac'].includes(origExt);
      if (
        allowedMimes[mime] ||
        hasValidAudioExt ||
        (allowAudio && (mime === 'application/octet-stream' || !mime) && (file.originalname || '').startsWith('voice-message'))
      ) {
        cb(null, true);
      } else {
        cb(
          new Error(
            audioOnly
              ? 'Only audio files (MP3, M4A, AAC, OGG, WAV, WEBM, FLAC) are allowed.'
              : allowAudio
                ? 'Only images, videos (MP4/WEBM/MOV), and voice/audio files (WEBM/M4A/MP3/OGG/WAV/AAC) are allowed.'
                : allowVideo
                  ? 'Only JPG, PNG, WEBP, GIF images and MP4, WEBM, MOV videos are allowed.'
                  : 'Only JPG, PNG, WEBP, or GIF images are allowed.'
          )
        );
      }
    },
  });
}

export const uploadAvatar = createUploader('avatars', false, 8 * 1024 * 1024);
export const uploadMessageMedia = createUploader('messages', true, 50 * 1024 * 1024, true);
export const uploadPostMedia = createUploader('posts', true, 50 * 1024 * 1024);
export const uploadChronicleMedia = createUploader('chronicles', true, 40 * 1024 * 1024);
export const uploadInsightMedia = createUploader('insights', true, 80 * 1024 * 1024);
export const uploadAudioTrack = createUploader('audio', false, 20 * 1024 * 1024, true, true);

export function getMediaKindFromMime(mime: string): 'image' | 'video' | 'audio' {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

export function getPublicUploadUrl(bucket: UploadBucket, filename: string): string {
  return `/uploads/${bucket}/${path.basename(filename)}`;
}
