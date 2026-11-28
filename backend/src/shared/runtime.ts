import type { Config } from '../config';
import type { Database } from '../db';
import type { ObjectStorage } from '../photos/storage';

export const APP_DEPS = Symbol('APP_DEPS');

export type AppDeps = {
  pool: Database;
  config: Config;
  storage: ObjectStorage;
  now?: () => Date;
  verifyTurnstile?: (token: string, ip: string) => Promise<'ok' | 'failed' | 'unavailable'>;
  schedule?: (task: () => Promise<void>) => void;
  /** 요청 로그 한 줄(JSON 문자열)을 받는 곳. 기본은 stdout */
  log?: (line: string) => void;
};
