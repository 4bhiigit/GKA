import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

const envCandidates = [
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../../../.env'),
];

for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
  }
}

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = 'file:./dev.db';
}

const parseCorsOrigins = (raw?: string, frontendUrl?: string): string[] => {
  const origins = new Set<string>();
  if (frontendUrl) {
    origins.add(frontendUrl.replace(/\/$/, ''));
  }
  if (raw) {
    for (const item of raw.split(',')) {
      const trimmed = item.trim().replace(/\/$/, '');
      if (trimmed) origins.add(trimmed);
    }
  }
  if ((process.env.NODE_ENV || 'development') !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }
  return Array.from(origins);
};

const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');

export const config = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl,
  corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS, frontendUrl),

  databaseUrl: process.env.DATABASE_URL,

  sessionSecret: process.env.SESSION_SECRET || '',
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY || '',
  allowGuestAccess: (process.env.ALLOW_GUEST_ACCESS || 'true').toLowerCase() !== 'false',

  geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
  geminiModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),

  embeddingProvider: (process.env.EMBEDDING_PROVIDER || 'gemini').trim() as 'gemini' | 'local',
  geminiEmbeddingModel: (process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001').trim(),

  vectorStoreType: (process.env.VECTOR_STORE_TYPE || 'embedded') as 'embedded' | 'qdrant',
  qdrantUrl: process.env.QDRANT_URL || 'http://localhost:6333',
  qdrantApiKey: process.env.QDRANT_API_KEY || '',

  githubToken: (process.env.GITHUB_TOKEN || '').trim(),
  githubClientId: (process.env.GITHUB_CLIENT_ID || '').trim(),
  githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || '').trim(),
  maxFilesPerRepo: parseInt(process.env.MAX_FILES_PER_REPO || '250', 10),
  maxFileSizeBytes: parseInt(process.env.MAX_FILE_SIZE_BYTES || '300000', 10), // ~300KB
};
