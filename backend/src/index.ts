import { createApp } from './app';
import { loadConfig } from './config';
import { createPool } from './db';
import { createStorage } from './photos/storage';

const config = loadConfig();
if (!config.databaseUrl || !config.linkSecret || (!config.jwtSecret && !config.jwksUrl)) {
  throw new Error('DATABASE_URL, INVIFE_LINK_SECRET, 그리고 SUPABASE_JWT_SECRET 또는 SUPABASE_URL 이 필요합니다.');
}

const app = await createApp({ pool: createPool(config.databaseUrl), config, storage: createStorage(config) });
await app.listen(config.port);
console.log(`invife backend http://localhost:${config.port}`);
