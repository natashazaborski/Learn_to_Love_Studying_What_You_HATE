import { MockProvider } from '../../apps/gateway/src/adapters/mock';
import { createApp } from '../../apps/gateway/src/app';
import { loadConfig } from '../../apps/gateway/src/config/env';
import { silentLogger } from '../../apps/gateway/src/middleware/logging';
import { StudyCoachDB, createCourse, initializeWorkspace, openDatabase } from '../../apps/web/src/db';
import { parseDocumentBytes } from '../../apps/web/src/ingestion/parse';
import { loadNodePdfjs } from '../../apps/web/src/test/pdfjs-node';
import { JobRunner } from '../../apps/web/src/ingestion/pipeline/runner';
import { AiService } from '../../apps/web/src/providers/ai-service';

const loadPdfjs = loadNodePdfjs;

/** fetch implementation that sends browser requests straight into an in-process gateway app. */
export function gatewayFetch(app: ReturnType<typeof createApp>, intercept?: (body: Record<string, unknown>) => Response | undefined): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = { ...(init?.headers as Record<string, string>), host: '127.0.0.1:3001' };
    if (init?.body && intercept) {
      const replaced = intercept(JSON.parse(String(init.body)) as Record<string, unknown>);
      if (replaced) return replaced;
    }
    return app.request(`http://127.0.0.1:3001${String(input)}`, { ...init, headers });
  }) as typeof fetch;
}

export async function setupPipeline(options: { intercept?: (body: Record<string, unknown>) => Response | undefined } = {}) {
  const { config, issues } = loadConfig({ GATEWAY_RATE_LIMIT_PER_MINUTE: '10000' });
  const app = createApp({ config, configIssues: issues, provider: new MockProvider(), logger: silentLogger });
  const db = await openDatabase(new StudyCoachDB(`eval-${crypto.randomUUID()}`));
  const { workspace } = await initializeWorkspace(db);
  const course = await createCourse(db, workspace.id, { title: 'ECON 101 (synthetic)', selfConfidence: 2 });
  const ai = new AiService(db, workspace.id, { fetchImpl: gatewayFetch(app, options.intercept) });
  const runner = new JobRunner({
    db,
    ai,
    parse: (bytes, format, signal) => parseDocumentBytes(bytes, format, { loadPdfjs, ...(signal ? { signal } : {}) }),
  });
  return { app, db, workspace, course, ai, runner };
}
