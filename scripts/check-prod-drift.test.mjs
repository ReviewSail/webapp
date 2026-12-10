// node --test scripts/check-prod-drift.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bundlePath,
  compareFile,
  compareMigrations,
  parseMigrationFile,
  readDeployedFiles,
  repoPathFor,
} from './check-prod-drift.mjs';

const DEPLOYMENT = '/tmp/user_fn_vqjzscdlfhgzzqhmkchw_73711e79-783d-46cd-90bf-dcf44641d8b7_48';

test('bundlePath reads absolute, relative and file:// names alike', () => {
  assert.equal(bundlePath(`${DEPLOYMENT}/source/index.ts`), 'index.ts');
  assert.equal(bundlePath('source/index.ts'), 'index.ts');
  assert.equal(bundlePath(`file://${DEPLOYMENT}/source/supabase/functions/a/index.ts`), 'supabase/functions/a/index.ts');
});

test('repoPathFor maps API-style and CLI-style deploys into the function folder', () => {
  // API deploy: files at the root of source/.
  assert.equal(
    repoPathFor('process-reviews', `${DEPLOYMENT}/source/textRules.ts`, `file://${DEPLOYMENT}/source/index.ts`),
    'supabase/functions/process-reviews/textRules.ts',
  );
  // CLI deploy: the repo layout is kept, and a shared file sits beside the function.
  const entry = `file://${DEPLOYMENT}/source/supabase/functions/stripe-webhook/index.ts`;
  assert.equal(
    repoPathFor('stripe-webhook', 'source/supabase/functions/stripe-webhook/index.ts', entry),
    'supabase/functions/stripe-webhook/index.ts',
  );
  assert.equal(
    repoPathFor('stripe-webhook', `${DEPLOYMENT}/source/supabase/functions/_shared/cors.ts`, entry),
    'supabase/functions/_shared/cors.ts',
  );
});

test('readDeployedFiles parses the multipart body by filename', async () => {
  const boundary = 'b0undary';
  const part = (field, filename, text) =>
    `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\n` +
    `Content-Type: application/typescript\r\n\r\n${text}\r\n`;
  const body =
    `--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n{"deno2_entrypoint_path":"source/index.ts"}\r\n` +
    part('file', `${DEPLOYMENT}/source/index.ts`, "import './rules.ts';\n") +
    part('file', 'source/rules.ts', 'export const x = 1;\n') +
    `--${boundary}--\r\n`;
  const response = new Response(body, { headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } });

  const files = await readDeployedFiles(response, 'demo', `file://${DEPLOYMENT}/source/index.ts`);
  assert.deepEqual([...files], [
    ['supabase/functions/demo/index.ts', "import './rules.ts';\n"],
    ['supabase/functions/demo/rules.ts', 'export const x = 1;\n'],
  ]);
});

test('readDeployedFiles refuses a body that is not multipart', async () => {
  const response = new Response('eszip', { headers: { 'content-type': 'application/octet-stream' } });
  await assert.rejects(readDeployedFiles(response, 'demo', 'index.ts'), /expected multipart/);
});

test('compareFile ignores only the known textRules.ts rewrite', () => {
  const path = 'supabase/functions/process-reviews/textRules.ts';
  const repo = "const plain = name.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');\n";
  const deployed = "const plain = name.normalize('NFD').replace(/[̀-ͯ]/g, '');\n";

  assert.deepEqual(compareFile(path, repo, repo), { status: 'same' });
  assert.equal(compareFile(path, repo, deployed).status, 'known');
  assert.equal(compareFile(path, repo, `${deployed}// changed\n`).status, 'different');
  // The same rewrite anywhere else is real drift.
  assert.equal(compareFile('supabase/functions/other/textRules.ts', repo, deployed).status, 'different');
});

test('compareFile reports where two files part ways', () => {
  const result = compareFile('a.ts', 'one\ntwo\nthree\n', 'one\nTWO\nthree\n');
  assert.equal(result.status, 'different');
  assert.equal(result.line, 2);
  assert.equal(result.repoLine, 'two');
  assert.equal(result.prodLine, 'TWO');
});

test('compareMigrations matches by version, then by name', () => {
  const repo = [
    '20260913111839_protect_opt_out_contacts.sql',
    '20261123145240_arrival_guest_help.sql',
    '20261209231516_guest_details_link.sql',
    '20261210000000_not_yet_applied.sql',
    'README.md',
  ].map(parseMigrationFile).filter(Boolean);
  const applied = [
    { version: '20260730163243', name: 'fix_anon_guest_flow' },
    { version: '20260913111839', name: 'protect_opt_out_contacts' },
    { version: '20261129122610', name: 'arrival_guest_help' },
    { version: '20261209231516', name: 'guest_details_link' },
    { version: '20261209235959', name: 'applied_by_hand' },
  ];

  const result = compareMigrations(repo, applied);
  assert.deepEqual(result.matched.map((m) => m.name), ['protect_opt_out_contacts', 'guest_details_link']);
  assert.deepEqual(result.renumbered, [
    { name: 'arrival_guest_help', repoVersion: '20261123145240', prodVersion: '20261129122610' },
  ]);
  assert.deepEqual(result.notApplied.map((m) => m.name), ['not_yet_applied']);
  assert.deepEqual(result.notInRepo.map((m) => m.name), ['applied_by_hand']);
  assert.deepEqual(result.baseline.map((m) => m.name), ['fix_anon_guest_flow']);
  assert.deepEqual(result.renamed, []);
});
