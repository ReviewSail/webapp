// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = ['src', 'supabase/functions'].flatMap(root =>
  (readdirSync(root, { recursive: true }) as string[]).map(file => join(root, file)))
  .filter(file => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file));

describe('ReviewSail’s colours', () => {
  it('has no leftover purple in the app or its emails', () => {
    const purple = /-(indigo|violet|purple)-\d|#(4f46e5|6366f1|4338ca|818cf8|7c3aed|8b5cf6)/i;
    expect(files.length).toBeGreaterThan(100);
    expect(files.filter(file => purple.test(readFileSync(file, 'utf8')))).toEqual([]);
  });
});
