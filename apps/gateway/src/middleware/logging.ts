import type { MiddlewareHandler } from 'hono';
import type { GatewayEnv } from '../types';

export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  msg: string;
  gatewayRequestId?: string;
  method?: string;
  path?: string;
  status?: number;
  durationMs?: number;
  operation?: string;
  provider?: string;
  errorCode?: string;
}

export type Logger = (entry: LogEntry) => void;

/** Structured single-line logs. Callers must only pass the fields in LogEntry. */
export const consoleLogger: Logger = (entry) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry });
  if (entry.level === 'error') console.error(line);
  else console.log(line);
};

export const silentLogger: Logger = () => {};

/**
 * Operational request logging. Deliberately records metadata only: never
 * request or response bodies, query strings, or headers (which may carry
 * credentials or student content).
 */
export function requestLogging(logger: Logger): MiddlewareHandler<GatewayEnv> {
  return async (c, next) => {
    const started = performance.now();
    const gatewayRequestId = crypto.randomUUID();
    c.set('gatewayRequestId', gatewayRequestId);
    c.header('X-Gateway-Request-Id', gatewayRequestId);
    await next();
    const errorCode = c.get('errorCode');
    const operation = c.get('operation');
    const provider = c.get('provider');
    logger({
      level: c.res.status >= 500 ? 'error' : c.res.status >= 400 ? 'warn' : 'info',
      msg: 'request',
      gatewayRequestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Math.round(performance.now() - started),
      ...(operation ? { operation } : {}),
      ...(provider ? { provider } : {}),
      ...(errorCode ? { errorCode } : {}),
    });
  };
}
