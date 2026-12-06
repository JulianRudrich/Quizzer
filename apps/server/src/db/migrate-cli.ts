import { loadDotEnv, parseEnv } from '../env';
import { runMigrations } from './migrate';

loadDotEnv();
const env = parseEnv(process.env);
await runMigrations(env.DATABASE_URL);
console.log('Migrations applied.');
