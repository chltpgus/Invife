import { createBrowserEditorClient } from '@/editor/fixture-client';
import type { EditorClient } from '@/editor/client';

let client: EditorClient | null = null;

/** 목 클라이언트는 직렬화 큐와 업로드 표를 들고 있어서, 탭 안에서 하나만 쓴다. 동시 업로드가 서로 덮어쓰지 않게 한다. */
export function createEditorClient(): EditorClient {
  client ??= createBrowserEditorClient();
  return client;
}
