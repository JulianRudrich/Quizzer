import { buildApp } from './app';
import { runMigrations } from './db/migrate';
import { loadDotEnv, parseEnv, usesSecureCookies } from './env';

loadDotEnv();
const env = parseEnv(process.env);

await runMigrations(env.DATABASE_URL);
const app = await buildApp(env);

if (env.NODE_ENV === 'production' && !usesSecureCookies(env)) {
  app.log.warn('PUBLIC_URL is not https: session cookies are sent without the Secure flag');
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, 'shutting down');
  try {
    // Closes Socket.IO first (preClose hook), then the HTTP server and the database.
    await app.close();
    process.exit(0);
  } catch (err) {
    app.log.error(err, 'error during shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: env.HOST, port: env.PORT });
