import { Controller, Get, Inject, Module, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HttpError } from '../http';
import { PublicRoute } from '../shared/auth.guard';
import { APP_DEPS, type AppDeps } from '../shared/runtime';

/** 변환 파이프라인이 남기는 공개·에디터 파일만. original·master.webp·임의 이름은 주지 않는다. */
const ALLOWED: Record<string, string> = {
  'w800.webp': 'image/webp',
  'w1200.webp': 'image/webp',
  'w1600.webp': 'image/webp',
  'thumb.webp': 'image/webp',
};

/**
 * 로컬 개발 전용. R2 가 없을 때 DATA_DIR 의 사진을 `GET /inv/{invitationId}/{photoId}/{file}` 로 준다.
 * 허용 파일은 변환이 남기는 `w800.webp`·`w1200.webp`·`w1600.webp`·`thumb.webp` 뿐이다(공개 JSON 키와 같다. w400 은 없다).
 * 프론트는 NEXT_PUBLIC_R2_BASE_URL 을 이 서버 주소로 두면 공개 JSON 의 상대 키(`inv/...`)가 그대로 열린다.
 * 운영(NODE_ENV=production), R2 설정, SERVE_LOCAL_MEDIA=false 면 404 다.
 * 키는 허용 목록과 저장소의 정규식(uuid/uuid/[A-Za-z0-9._-]+)만 통과하므로 `..`·슬래시로 DATA_DIR 밖을 읽을 수 없다.
 * 원본(`original`)과 변환 원본(`master.webp`)은 주지 않는다.
 */
@PublicRoute()
@Controller('inv')
class LocalMediaController {
  constructor(@Inject(APP_DEPS) private readonly deps: AppDeps) {}

  @Get(':invitationId/:photoId/:file')
  async file(
    @Param('invitationId') invitationId: string,
    @Param('photoId') photoId: string,
    @Param('file') file: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { config, storage } = this.deps;
    if (!config.serveLocalMedia || storage.kind !== 'local') throw new HttpError(404, 'not_found');
    const type = ALLOWED[file];
    if (!type) throw new HttpError(404, 'not_found');
    const key = `inv/${invitationId}/${photoId}/${file}`;
    let body: Buffer | null;
    try {
      body = await storage.get(key);
    } catch {
      throw new HttpError(404, 'not_found');
    }
    if (!body) throw new HttpError(404, 'not_found');
    response.setHeader('Content-Type', type);
    response.setHeader('Cache-Control', 'no-cache');
    // 다른 오리진(localhost:3000)의 <img> 가 읽을 수 있게 한다.
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    response.end(body);
  }
}

@Module({ controllers: [LocalMediaController] })
export class LocalMediaModule {}
