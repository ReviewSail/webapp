// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { bookingPage } from './reviewPages';

const folder = new URL('../../supabase/migrations/', import.meta.url);

it('keeps a property’s Booking.com page, and no other address', async () => {
  const db = new PGlite();
  await db.exec('CREATE TABLE public.locations (id int PRIMARY KEY); INSERT INTO public.locations VALUES (1);');
  await db.exec(readFileSync(new URL(readdirSync(folder).find(name => name.endsWith('_booking_page.sql'))!, folder), 'utf8'));
  const save = (url: string | null) => db.query('UPDATE public.locations SET booking_page_url = $1', [url]);
  const saved = async () => (await db.query<{ booking_page_url: string | null }>('SELECT booking_page_url FROM public.locations')).rows[0].booking_page_url;
  expect(await saved()).toBeNull();
  const { url } = bookingPage('booking.com/hotel/se/gransang-loft-house.sv.html?aid=1');
  await save(url!);
  for (const other of ['', 'https://www.booking.com/Share-abc', 'https://evil.example/hotel/se/x.html', `${url}?aid=1`, `${url}\nhttps://evil.example`,
    'https://www.booking.com/hotel/se/../../x.html']) await expect(save(other)).rejects.toThrow(/locations_booking_page/);
  expect(await saved()).toBe('https://www.booking.com/hotel/se/gransang-loft-house.html');
  await save(null);
  await db.close();
}, 30_000);
