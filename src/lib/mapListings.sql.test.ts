// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const folder = new URL('../../supabase/migrations/', import.meta.url);

it('leaves existing properties unanswered, and takes only the answers the app offers', async () => {
  const db = new PGlite();
  await db.exec('CREATE TABLE public.locations (id int PRIMARY KEY); INSERT INTO public.locations VALUES (1);');
  await db.exec(readFileSync(new URL(readdirSync(folder).find(name => name.endsWith('_get_found_on_maps.sql'))!, folder), 'utf8'));
  const saved = async () => (await db.query('SELECT place_kind, maps_done FROM public.locations')).rows;
  expect(await saved()).toEqual([{ place_kind: null, maps_done: false }]);
  await db.exec(`UPDATE public.locations SET place_kind = 'home'`);
  await db.exec(`UPDATE public.locations SET place_kind = 'lodging', maps_done = true`);
  await expect(db.exec(`UPDATE public.locations SET place_kind = 'castle'`)).rejects.toThrow(/check constraint/);
  expect(await saved()).toEqual([{ place_kind: 'lodging', maps_done: true }]);
  await db.close();
}, 30_000);
