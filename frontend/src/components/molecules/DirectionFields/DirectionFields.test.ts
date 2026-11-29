import { describe, expect, it } from 'vitest';
import { makeDraft } from '@/domain/editor';
import { pickAddress } from '@/components/molecules/PostcodeSearch';
import { setAddress } from '@/components/molecules/editorForm/shared';

const base = makeDraft({ theme: 'ivory' }, new Date('2026-11-17T03:00:00.000Z'), 'd1');
const placed = { ...base, invitation: { ...base.invitation, ceremony: { ...base.invitation.ceremony, address: '서울 중구 세종대로 110\n3층', lat: 37.5663, lng: 126.9779 } } };

describe('주소 검색', () => {
  it('도로명이 없으면 지번 주소를 고른다', () => {
    expect(pickAddress({ roadAddress: '서울 중구 세종대로 110', jibunAddress: '서울 중구 태평로1가 31', autoJibunAddress: '' })).toBe('서울 중구 세종대로 110');
    expect(pickAddress({ roadAddress: '', jibunAddress: '', autoJibunAddress: '서울 중구 태평로1가 31' })).toBe('서울 중구 태평로1가 31');
  });

  it('도로명이 바뀌면 예전 좌표를 버리고, 상세 주소만 바뀌면 둔다', () => {
    const moved = setAddress(placed, '서울 강남구 테헤란로 152', '3층').invitation.ceremony;
    expect(moved).toMatchObject({ address: '서울 강남구 테헤란로 152\n3층' });
    expect(moved.lat).toBeUndefined();
    expect(moved.lng).toBeUndefined();
    expect(setAddress(placed, '서울 중구 세종대로 110', '5층').invitation.ceremony).toMatchObject({ address: '서울 중구 세종대로 110\n5층', lat: 37.5663, lng: 126.9779 });
  });
});
