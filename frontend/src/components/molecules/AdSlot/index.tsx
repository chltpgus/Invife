'use client';

import { useAppSettings } from '@/domain/host/query';

/** 만드는 사람 화면의 광고 자리. 광고 스크립트는 없고, 서버 `showAds` 가 참일 때만 자리를 그린다. */
const AdSlot = () => {
  const settings = useAppSettings();
  if (!settings.data?.ok || !settings.data.settings.showAds) return null;
  return (
    <aside className="ed-ad" aria-label="광고">
      <span className="ed-caption">광고</span>
      <div className="ed-ad-box" />
    </aside>
  );
};

export default AdSlot;
