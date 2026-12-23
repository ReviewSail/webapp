// @vitest-environment node
//
// Runs the real migration against a stand-in for pg_cron.
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const folder = new URL('../../supabase/migrations/', import.meta.url);
const file = readdirSync(folder).find(name => name.endsWith('_move_jobs_off_busy_minutes.sql'))!;
const migration = readFileSync(new URL(file, folder), 'utf8');

const JOBS = [
  ['invoke-process-reviews', '0 * * * *', 'process-reviews'],
  ['invoke-weekly-summary', '0 8 * * 1', 'weekly-summary'],
  ['invoke-monthly-summary', '0 13 1 * *', 'weekly-summary'],
  ['invoke-account-deletions', '20 * * * *', 'delete-account'],
  ['invoke-owner-feedback-alerts', '* * * * *', 'owner-feedback-alerts'],
];
const command = (target: string) => `select net.http_post(url := 'https://x.invalid/functions/v1/${target}', headers := private.cron_auth_header())`;

let db: PGlite;
const schedules = async () => Object.fromEntries((await db.query<{ jobname: string; schedule: string }>('SELECT jobname, schedule FROM cron.job')).rows
  .map(row => [row.jobname, row.schedule]));

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, jobname text, schedule text, command text);
    CREATE FUNCTION cron.alter_job(job_id bigint, schedule text) RETURNS void LANGUAGE sql
      AS $$ UPDATE cron.job SET schedule = $2 WHERE jobid = $1 $$;`);
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('TRUNCATE cron.job');
  for (const [name, schedule, target] of JOBS) await db.query('INSERT INTO cron.job(jobname, schedule, command) VALUES ($1, $2, $3)', [name, schedule, command(target)]);
});

describe('when the background jobs run', () => {
  it('gives each job two runs half an hour apart, never on a minute divisible by five', async () => {
    await db.exec(migration);
    const { 'invoke-owner-feedback-alerts': alerts, ...others } = await schedules();
    expect(alerts).toBe('* * * * *');
    expect(Object.keys(others)).toHaveLength(4);
    for (const schedule of Object.values(others)) {
      const [first, second] = schedule.split(' ')[0].split(',').map(Number);
      expect(second - first).toBe(30);
      expect(first % 5).not.toBe(0);
      expect(second % 5).not.toBe(0);
    }
  });
  it('keeps each job’s hour and day', async () => {
    const before = await schedules();
    await db.exec(migration);
    const after = await schedules();
    for (const [name] of JOBS) expect(after[name].split(' ').slice(1)).toEqual(before[name].split(' ').slice(1));
  });
  it('can run again without changing anything', async () => {
    await db.exec(migration);
    const once = await schedules();
    await db.exec(migration);
    expect(await schedules()).toEqual(once);
  });
  it.each([
    ['is missing', `DELETE FROM cron.job WHERE jobname = 'invoke-account-deletions'`],
    ['has other hours', `UPDATE cron.job SET schedule = '0 9 * * 1' WHERE jobname = 'invoke-account-deletions'`],
    ['calls something else', `UPDATE cron.job SET command = 'select 1' WHERE jobname = 'invoke-account-deletions'`],
  ])('changes nothing when a job %s', async (_, change) => {
    await db.exec(change);
    const before = await schedules();
    await expect(db.exec(migration)).rejects.toThrow(/invoke-account-deletions/);
    expect(await schedules()).toEqual(before);
  });
});
