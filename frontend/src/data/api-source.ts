import { clientInstance } from '@/api/clientInstance';
import type { GuestDataSource, StaticParam } from '@/data/source';
import type { InvitationDomain } from '@/domain/invitation/api.type';
import type { Invitation } from '@/domain/types';

/** 빌드 때 공개 초대장 JSON 만 받는다. 공유 clientInstance 를 쓰고, 공개 요청이라 익명 로그인 토큰을 붙이지 않는다. */
export function createApiGuestDataSource(): GuestDataSource {
  return {
    async listStaticParams() {
      const response = await clientInstance.get<InvitationDomain.List.Res>('/v1/invitations', { skipAuth: true });
      if (response.status >= 400) throw new Error(`static params failed: ${response.status}`);
      return response.data.map((item): StaticParam => ({ slug: item.slug }));
    },
    async getInvitation(slug) {
      const response = await clientInstance.get<Invitation>('/v1/invitations/{slug}', { path: { slug }, skipAuth: true });
      if (response.status === 404) return null;
      if (response.status >= 400) throw new Error(`invitation failed: ${response.status}`);
      return response.data;
    },
  };
}

/** OG 이미지용 커버. 공개 R2 파일이라 토큰을 붙이지 않는다. */
export async function downloadAsset(url: string): Promise<Buffer> {
  const response = await clientInstance.get<ArrayBuffer>(url, { skipAuth: true, responseType: 'arraybuffer' });
  if (response.status >= 400) throw new Error(`asset failed: ${response.status} ${url}`);
  return Buffer.from(response.data);
}
