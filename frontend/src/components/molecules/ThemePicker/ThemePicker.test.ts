import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ThemePicker from '@/components/molecules/ThemePicker';
import { themeChoices } from '@/editor/themes';

describe('테마 선택', () => {
  it('카드마다 그 테마 색으로 커버를 그리고 고른 카드만 켠다', () => {
    const html = renderToStaticMarkup(createElement(ThemePicker, { value: 'sage', onChange: () => undefined }));
    for (const theme of themeChoices) expect(html).toContain(`data-theme="${theme.id}"`);
    expect(html.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true"[^>]*aria-label="Sage · Forest"/);
  });
});
