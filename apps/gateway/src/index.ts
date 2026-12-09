import { serve } from '@hono/node-server';
import { createProvider } from './adapters';
import { createApp } from './app';
import { ConfigError, loadConfig, loadEnvFiles } from './config/env';
import { consoleLogger } from './middleware/logging';

function main(): void {
  const envFiles = loadEnvFiles();
  let loaded;
  try {
    loaded = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[gateway] ${error.message}`);
      process.exit(1);
    }
    throw error;
  }
  const { config, issues } = loaded;
  const provider = createProvider(config);
  const app = createApp({ config, configIssues: issues, provider, logger: consoleLogger });

  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    console.log(`[gateway] listening on http://${config.host}:${info.port} (provider: ${provider.id})`);
    if (envFiles.length > 0) console.log(`[gateway] loaded ${envFiles.join(', ')} from the repository root`);
    for (const issue of issues) console.warn(`[gateway] CONFIGURATION ERROR: ${issue}`);
    if (provider.id === 'mock') console.log('[gateway] mock mode: responses are synthetic; no AI provider is contacted.');
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
