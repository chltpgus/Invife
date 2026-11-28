'use client';

import { useEffect, useRef } from 'react';
import Alert from '@/components/atoms/svg/Alert';

interface TurnstileProps {
  siteKey: string;
  onToken: (token: string) => void;
  error?: boolean;
}

const Turnstile = ({ siteKey, onToken, error = false }: TurnstileProps) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const holder = ref.current;
    if (!holder) return;
    let cancelled = false;
    let widgetId: string | undefined;
    let script: HTMLScriptElement | undefined;
    const render = () => {
      if (cancelled || !window.turnstile || !ref.current || widgetId) return;
      widgetId = window.turnstile.render(ref.current, { sitekey: siteKey, callback: onToken });
    };
    if (window.turnstile) render();
    else {
      script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.onload = render;
      document.body.appendChild(script);
    }
    return () => {
      cancelled = true;
      if (widgetId) window.turnstile?.remove(widgetId);
      script?.remove();
    };
  }, [onToken, siteKey]);
  return (
    <div className="turnstile-slot">
      <div ref={ref} />
      {error ? (
        <p className="field-error" role="alert">
          <Alert size={16} />
          확인을 완료해 주세요
        </p>
      ) : null}
    </div>
  );
};

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void }) => string;
      remove: (widgetId: string) => void;
    };
  }
}

export default Turnstile;
