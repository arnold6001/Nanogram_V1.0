export const APP_PUBLIC_ORIGIN = 'https://nanogram-2-473763682969.europe-west2.run.app';

export function buildPublicUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${APP_PUBLIC_ORIGIN}${normalized}`;
}
