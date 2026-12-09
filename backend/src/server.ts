import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { config } from './config';
import routes from './routes';
import { VectorStoreService } from './services/vectorStore';
import { prisma } from './db/prisma';

const app = express();

app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security Headers
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-XSS-Protection', '0');
  next();
});

// Strict CORS allowlist
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      const normalized = origin.replace(/\/$/, '');
      if (config.corsOrigins.includes(normalized)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} is not allowed by CORS`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Request logger
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (!req.path.includes('/status')) {
      console.log(`[${req.method}] ${req.path} -> ${res.statusCode} (${duration}ms)`);
    }
  });
  next();
});

// API Routes
app.use('/api', routes);

// Root & Health Routes
app.get('/', (req: Request, res: Response) => {
  res.json({
    name: 'GitHub Knowledge Assistant (GKA) API',
    status: 'online',
    version: '1.0.0',
    frontendUrl: config.frontendUrl,
    endpoints: {
      health: '/api/health',
      repositories: '/api/repos',
      chat: '/api/chat',
      auth: '/api/auth/github',
    },
    message: 'Backend API is running. Access the Web UI at ' + config.frontendUrl,
  });
});

app.get('/health', (req: Request, res: Response) => {
  res.redirect('/api/health');
});

// 404 JSON Catch-All Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({
    error: `Endpoint not found: [${req.method}] ${req.path}`,
    code: 'NOT_FOUND',
  });
});

// Global Error Handler
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  const isCorsError = typeof err?.message === 'string' && err.message.includes('not allowed by CORS');
  if (isCorsError) {
    res.status(403).json({ error: 'CORS origin denied', code: 'CORS_FORBIDDEN' });
    return;
  }
  console.error('[Unhandled Error]', err?.message || err);
  res.status(500).json({
    error: config.nodeEnv === 'production' ? 'Internal Server Error' : err?.message || 'Internal Server Error',
  });
});

// Start Server
const startServer = async () => {
  try {
    const prismaDir = path.resolve(__dirname, '../prisma');
    if (!fs.existsSync(prismaDir)) {
      fs.mkdirSync(prismaDir, { recursive: true });
    }

    await VectorStoreService.init();
    await prisma.$connect();
    console.log('✅ Database connected successfully');

    app.listen(config.port, () => {
      console.log(`🚀 GitHub Knowledge Assistant API running on http://localhost:${config.port}`);
      console.log(`📡 Health Check: http://localhost:${config.port}/api/health`);
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
