import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { secureHeaders } from 'hono/secure-headers';
import type { ModelProvider } from '@study-coach/core';
import type { GatewayConfig } from './config/env';
import { checkRequestOrigin } from './guards/origin';
import { type Logger, consoleLogger, requestLogging } from './middleware/logging';
import { aiRoute } from './routes/ai';
import { healthRoute } from './routes/health';
import { errorResponse, gatewayError } from './routes/respond';
import type { GatewayEnv } from './types';

export interface AppDeps {
  config: GatewayConfig;
  configIssues: string[];
  provider: ModelProvider;
  logger?: Logger;
  /** Clock injection for deterministic rate-limit tests. */
  now?: () => number;
}

export function createApp(deps: AppDeps) {
  const { config } = deps;
  const logger = deps.logger ?? consoleLogger;
  const app = new Hono<GatewayEnv>();

  app.use('*', requestLogging(logger));
  app.use('*', secureHeaders({ crossOriginResourcePolicy: 'same-origin', referrerPolicy: 'no-referrer' }));

  app.use('/api/*', async (c, next) => {
    const check = checkRequestOrigin(
      { host: c.req.header('host'), origin: c.req.header('origin'), secFetchSite: c.req.header('sec-fetch-site') },
      config.allowedOrigins,
      config.allowNonLoopback,
    );
    if (!check.ok) return errorResponse(c, gatewayError('FORBIDDEN_ORIGIN', check.reason));
    return next();
  });

  // The frontend normally reaches the gateway through a same-origin proxy, so
  // CORS is only a restricted fallback for the configured local origins.
  app.use(
    '/api/*',
    cors({
      origin: (origin) => (config.allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST'],
      allowHeaders: ['Content-Type'],
      maxAge: 600,
    }),
  );

  app.route('/api/health', healthRoute(deps));
  app.route('/api/ai', aiRoute(deps));

  app.notFound((c) => errorResponse(c, gatewayError('INVALID_REQUEST', 'Not found.'), null, undefined, 404));
  app.onError((error, c) => {
    // Log the error class only; messages can contain request content.
    logger({ level: 'error', msg: `unhandled ${error.name}`, gatewayRequestId: c.get('gatewayRequestId') });
    return errorResponse(c, gatewayError('INTERNAL_ERROR', 'An unexpected gateway error occurred.'));
  });

  return app;
}
