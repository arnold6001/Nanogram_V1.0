import { useEffect, useRef, useState } from 'react';
import { GOOGLE_OAUTH_CLIENT_ID } from '../lib/firebase';

interface GoogleIdentityButtonProps {
  text?: 'signin_with' | 'signup_with' | 'continue_with';
  disabled?: boolean;
  onCredential: (googleIdToken: string) => void;
  onError?: (message: string) => void;
}

interface GisAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      shape?: 'rectangular' | 'pill';
      text?: 'signin_with' | 'signup_with' | 'continue_with';
      width?: number;
      logo_alignment?: 'left' | 'center';
    }
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GisAccountsId;
      };
    };
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let gisLoadPromise: Promise<boolean> | null = null;

function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export function GoogleIdentityButton({
  text = 'continue_with',
  disabled = false,
  onCredential,
  onError,
}: GoogleIdentityButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    onCredentialRef.current = onCredential;
    onErrorRef.current = onError;
  }, [onCredential, onError]);

  useEffect(() => {
    if (!GOOGLE_OAUTH_CLIENT_ID) return;
    let cancelled = false;

    void loadGisScript().then((loaded) => {
      if (cancelled || !loaded || !containerRef.current || !window.google?.accounts?.id) {
        if (!cancelled && !loaded) {
          onErrorRef.current?.(
            'Could not load Google Sign-In script. Please sign in with email, username, or phone below.'
          );
        }
        return;
      }

      try {
        window.google.accounts.id.initialize({
          client_id: GOOGLE_OAUTH_CLIENT_ID,
          use_fedcm_for_prompt: true,
          cancel_on_tap_outside: true,
          callback: (response) => {
            if (response.credential) {
              onCredentialRef.current(response.credential);
            } else {
              onErrorRef.current?.('Google did not return a sign-in token. Please try again.');
            }
          },
        });

        const width = Math.min(360, Math.max(220, containerRef.current.clientWidth || 320));
        containerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'rectangular',
          text,
          width,
          logo_alignment: 'center',
        });
        setReady(true);
      } catch {
        onErrorRef.current?.(
          'Google direct sign-in is unavailable in this browser. Please sign in with email, username, or phone below.'
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [text]);

  if (!GOOGLE_OAUTH_CLIENT_ID) return null;

  return (
    <div
      className={`w-full flex flex-col items-center justify-center ${
        disabled ? 'opacity-60 pointer-events-none' : ''
      }`}
    >
      <div
        ref={containerRef}
        className={`w-full flex justify-center overflow-hidden rounded-xl ${ready ? 'min-h-[44px]' : 'h-0'}`}
      />
    </div>
  );
}
