/** 약관·개인정보처리방침 문구. 본문이 확정되면 이 파일만 바꾼다. */
export const legal = {
  preparing: '준비 중',
  terms: {
    title: '이용약관',
    body: '이 문서는 준비 중이에요. 출시 전에 확정된 내용으로 바꿀 거예요.',
  },
  privacy: {
    title: '개인정보처리방침',
    body: '이 문서는 준비 중이에요. 출시 전에 확정된 내용으로 바꿀 거예요.',
  },
  /**
   * 로그인 안내 한 줄. `{terms}`, `{privacy}` 자리에 각 문서 제목 링크가 들어간다.
   */
  notice: '로그인하면 {terms}과 {privacy}에 동의하게 돼요.',
} as const;

export type LegalPage = keyof Pick<typeof legal, 'terms' | 'privacy'>;
