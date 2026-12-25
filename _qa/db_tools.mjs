// Maintenance helper for the classroom Neon database. Never prints the connection string or password hashes.
// Usage: node _qa/db_tools.mjs status | reset
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const mode = process.argv[2] || 'status';
const url = (process.env.DATABASE_URL || fs.readFileSync(path.join(ROOT, 'private', 'neon-database-url.txt'), 'utf8')).trim();
const cfg = { connectionString: url, max: 1, connectionTimeoutMillis: 15000 };
if (!/localhost|127\.0\.0\.1/.test(url)) cfg.ssl = { rejectUnauthorized: false };
const pool = new pg.Pool(cfg);
try {
  if (mode === 'reset') {
    const seedPath = process.env.SEED_STORE || path.join(ROOT, 'data', 'store.json');
    const seed = JSON.parse(fs.readFileSync(seedPath, 'utf8'));
    if (!Array.isArray(seed.users) || seed.users.length !== 20 || seed.users.some(u => u.loginCount || u.aiCount || u.progress)) throw new Error('Local seed is not the clean initial state.');
    await pool.query('CREATE TABLE IF NOT EXISTS classroom_state (id integer PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    await pool.query('INSERT INTO classroom_state (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()', [JSON.stringify(seed)]);
    console.log('Neon classroom_state reset to clean initial seed.');
  }
  const r = await pool.query('SELECT data, updated_at FROM classroom_state WHERE id = 1');
  if (!r.rows[0]) { console.log('No classroom_state row'); process.exitCode = 1; }
  else {
    const s = r.rows[0].data; const u = s.users || [];
    console.log(JSON.stringify({ storage: 'Neon PostgreSQL', updatedAt: r.rows[0].updated_at, users: u.length, enabled: u.filter(x => x.enabled).length, maxOnline: s.settings?.maxOnline, totalLogins: u.reduce((n, x) => n + (x.loginCount || 0), 0), totalAiEvents: u.reduce((n, x) => n + (x.aiCount || 0), 0), usersWithProgress: u.filter(x => x.progress && x.progress.attempts > 0).length, firstUser: u[0] ? { label: u[0].label, loginCount: u[0].loginCount || 0, lastView: u[0].lastView || null, answered: u[0].progress?.answered || 0, accuracy: u[0].progress?.accuracy || 0, lastAiQuery: u[0].lastAiQuery || null } : null }, null, 2));
  }
} finally { await pool.end(); }
