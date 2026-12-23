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
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/webm': '.webm',
};

export type UploadBucket = keyof typeof UPLOAD_SUBDIRS;

function createUploader(bucket: UploadBucket, allowVideo: boolean, maxBytes: number, allowAudio = false) {
  const allowedMimes = allowVideo
    ? { ...IMAGE_MIME_EXT, ...VIDEO_MIME_EXT, ...(allowAudio ? AUDIO_MIME_EXT : {}) }
    : IMAGE_MIME_EXT;

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureDirectories();
      cb(null, UPLOAD_SUBDIRS[bucket]);
    },
    filename: (_req, file, cb) => {
      const ext = allowedMimes[file.mimetype.split(';', 1)[0].toLowerCase()];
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
      if (allowedMimes[file.mimetype.split(';', 1)[0].toLowerCase()]) {
        cb(null, true);
      } else {
        cb(
          new Error(
            allowVideo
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

export function getMediaKindFromMime(mime: string): 'image' | 'video' | 'audio' {
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'image';
}

export function getPublicUploadUrl(bucket: UploadBucket, filename: string): string {
  return `/uploads/${bucket}/${path.basename(filename)}`;
}
