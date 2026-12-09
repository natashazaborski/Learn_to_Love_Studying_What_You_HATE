import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { recoverInterruptedDrafts } from '../db';
import { parseInBrowser } from '../ingestion/parse-client';
import { JobRunner } from '../ingestion/pipeline/runner';
import { AiService } from '../providers/ai-service';
import { useWorkspace } from './workspace-context';

interface Services {
  ai: AiService;
  runner: JobRunner;
}

const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const value = useContext(ServicesContext);
  if (!value) throw new Error('useServices must be used inside ServicesProvider');
  return value;
}

/**
 * Creates the AI service and the background job runner for the current
 * workspace. The runner only works while this tab is open; with several tabs
 * open, a Web Lock ensures exactly one of them processes jobs.
 */
export function ServicesProvider({ children }: { children: ReactNode }) {
  const { db, workspace } = useWorkspace();
  const services = useMemo(() => {
    const ai = new AiService(db, workspace.id);
    const runner = new JobRunner({ db, ai, parse: parseInBrowser });
    return { ai, runner };
  }, [db, workspace.id]);

  useEffect(() => {
    void recoverInterruptedDrafts(db, workspace.id);
    services.runner.start();
    return () => services.runner.stop();
  }, [db, workspace.id, services]);

  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}
