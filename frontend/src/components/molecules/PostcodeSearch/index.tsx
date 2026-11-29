'use client';

import { useEffect, useRef, useState } from 'react';

/** 카카오(다음) 우편번호 서비스. 키가 없다. t1.daumcdn.net 은 2026-11-30 에 닫혀서 kakaocdn 에서 받는다. */
const SCRIPT_SRC = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';

interface PostcodeResult {
  roadAddress: string;
  jibunAddress: string;
  autoJibunAddress: string;
}

declare global {
  interface Window {
    daum?: { Postcode?: new (options: { oncomplete: (data: PostcodeResult) => void; width: string; height: string }) => { embed: (element: HTMLElement) => void } };
  }
}

/** 고른 주소. 도로명이 없으면 지번이다. */
export function pickAddress(data: PostcodeResult): string {
  return data.roadAddress || data.jibunAddress || data.autoJibunAddress;
}

let loading: Promise<void> | undefined;

function loadScript(): Promise<void> {
  if (window.daum?.Postcode) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      loading = undefined;
      reject(new Error('postcode'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

interface PostcodeSearchProps {
  onSelect: (address: string) => void;
}

/** 열릴 때만 스크립트를 받아 이 자리에 검색 화면을 끼운다. 못 받으면 안내만 낸다. */
const PostcodeSearch = ({ onSelect }: PostcodeSearchProps) => {
  const holder = useRef<HTMLDivElement>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadScript()
      .then(() => {
        const Postcode = window.daum?.Postcode;
        if (cancelled || !holder.current) return;
        if (!Postcode) throw new Error('postcode');
        new Postcode({ oncomplete: (data) => select.current(pickAddress(data)), width: '100%', height: '100%' }).embed(holder.current);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failed) return <p className="ed-hint">주소 검색을 불러오지 못했어요. 아래에 직접 입력해 주세요.</p>;
  return <div ref={holder} className="ed-postcode" />;
};

export default PostcodeSearch;
