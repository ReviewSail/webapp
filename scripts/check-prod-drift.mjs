#!/usr/bin/env node
// Compares what production Supabase runs with what a git ref says it should.
// Read-only: it only sends GET requests and never deploys or applies anything.
//
//   SUPABASE_ACCESS_TOKEN=sbp_... node scripts/check-prod-drift.mjs [--ref origin/main] [--diff]
//
// Checks:
//   - every deployed edge function's source files against supabase/functions/
//   - the applied migration history against supabase/migrations/
//
// The token is a Supabase personal access token with access to the project
// (Dashboard > Account > Access Tokens). Run `git fetch origin` first so
// origin/main is current.
//
// Exit code: 0 when production matches, 1 when something differs, 2 when the
// check itself could not run.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'vqjzscdlfhgzzqhmkchw';
const API_URL = (process.env.SUPABASE_API_URL || 'https://api.supabase.com').replace(/\/+$/, '');
const FUNCTIONS_DIR = 'supabase/functions';
const MIGRATIONS_DIR = 'supabase/migrations';

// Differences that are expected and harmless. Each one rewrites the production
// text the way the deploy changed it back, so anything else in the same file
// still counts.
export const KNOWN_DIFFERENCES = [
  {
    path: 'supabase/functions/process-reviews/textRules.ts',
    reason: 'deploys write the \\u0300-\\u036f range as literal combining characters',
    undo: (text) => text.replaceAll('̀-ͯ', '\\u0300-\\u036f'),
  },
];

// ---------------------------------------------------------------------------
// Deployed file names

// Deployed files live under /tmp/user_fn_<deployment>/source/. Deno 1 bundles
// name them absolutely, Deno 2 bundles relative to /tmp/user_fn_<deployment>/.
// Either way, return the path inside source/.
export function bundlePath(name) {
  let path = name.startsWith('file://') ? fileURLToPath(name) : name;
  path = path.replace(/^\/tmp\/user_fn_[^/]+\//, '');
  path = posix.normalize(path).replace(/^source\//, '');
  return path;
}

// Where a deployed file belongs in the repo. A CLI deploy keeps the repo
// layout (source/supabase/functions/<slug>/index.ts); an API deploy puts the
// function's files at the root (source/index.ts). Paths are taken relative to
// the entrypoint's folder, so both land in supabase/functions/<slug>/, and a
// shared file such as ../_shared/cors.ts lands in supabase/functions/_shared/.
export function repoPathFor(slug, deployedName, entrypointPath) {
  const file = bundlePath(deployedName);
  const entryDir = posix.dirname(bundlePath(entrypointPath));
  const relative = posix.relative(`/${entryDir}`, `/${file}`);
  return posix.join(FUNCTIONS_DIR, slug, relative);
}

// The body endpoint answers `Accept: multipart/form-data` with one part per
// source file, named by its Content-Disposition filename.
export async function readDeployedFiles(response, slug, entrypointPath) {
  const type = response.headers.get('content-type') || '';
  if (!type.startsWith('multipart/form-data')) {
    throw new Error(`expected multipart/form-data, got "${type || 'no content type'}"`);
  }
  const form = await response.formData();
  const files = new Map();
  for (const [, value] of form) {
    if (typeof value === 'string' || !value.name) continue;
    files.set(repoPathFor(slug, value.name, entrypointPath), await value.text());
  }
  return files;
}

// ---------------------------------------------------------------------------
// Comparing

export function compareFile(path, repoText, prodText) {
  if (repoText === prodText) return { status: 'same' };
  const known = KNOWN_DIFFERENCES.find((entry) => entry.path === path);
  if (known && known.undo(prodText) === repoText) return { status: 'known', reason: known.reason };
  return { status: 'different', ...firstDifference(repoText, prodText) };
}

function firstDifference(a, b) {
  const left = a.split('\n');
  const right = b.split('\n');
  let line = 0;
  while (line < left.length && line < right.length && left[line] === right[line]) line++;
  return { line: line + 1, repoLine: left[line], prodLine: right[line], repoLines: left.length, prodLines: right.length };
}

export function parseMigrationFile(path) {
  const match = /^(\d+)_(.+)\.sql$/.exec(posix.basename(path));
  return match ? { version: match[1], name: match[2] } : null;
}

// Matches repo migrations with the applied history, by version first and by
// name second (a migration applied through the dashboard or MCP gets a new
// version stamp). Applied migrations older than the first repo file predate
// supabase/migrations/ and are counted separately.
export function compareMigrations(repo, applied) {
  const byVersion = new Map(applied.map((entry) => [entry.version, entry]));
  const claimed = new Set();
  const matched = [];
  const renamed = [];
  const renumbered = [];
  const notApplied = [];

  for (const migration of repo) {
    const sameVersion = byVersion.get(migration.version);
    if (sameVersion) {
      claimed.add(sameVersion.version);
      if (sameVersion.name === migration.name) matched.push(migration);
      else renamed.push({ version: migration.version, repoName: migration.name, prodName: sameVersion.name });
    }
  }
  for (const migration of repo) {
    if (byVersion.has(migration.version)) continue;
    const sameName = applied.find((entry) => entry.name === migration.name && !claimed.has(entry.version));
    if (sameName) {
      claimed.add(sameName.version);
      renumbered.push({ name: migration.name, repoVersion: migration.version, prodVersion: sameName.version });
    } else {
      notApplied.push(migration);
    }
  }

  const first = repo.reduce((min, m) => (min === null || BigInt(m.version) < min ? BigInt(m.version) : min), null);
  const baseline = [];
  const notInRepo = [];
  for (const entry of applied) {
    if (claimed.has(entry.version)) continue;
    if (first !== null && BigInt(entry.version) < first) baseline.push(entry);
    else notInRepo.push(entry);
  }
  return { matched, renamed, renumbered, notApplied, notInRepo, baseline };
}

// ---------------------------------------------------------------------------
// Sources

function git(args, options = {}) {
  return execFileSync('git', args, { cwd: repoRoot(), maxBuffer: 64 * 1024 * 1024, ...options });
}

let root;
function repoRoot() {
  root ??= execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dirname(fileURLToPath(import.meta.url)) })
    .toString().trim();
  return root;
}

function listAtRef(ref, dir) {
  return git(['ls-tree', '-r', '-z', '--name-only', ref, '--', `${dir}/`])
    .toString().split('\0').filter(Boolean);
}

function readAtRef(ref, path) {
  return git(['cat-file', 'blob', `${ref}:${path}`]).toString('utf8');
}

// Only GET: this script must never change production.
async function api(path, accept = 'application/json') {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, Accept: accept },
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 200);
    throw new Error(`GET ${path} returned ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response;
}

// ---------------------------------------------------------------------------
// Report

const ignoredRepoFile = (path) => posix.basename(path).startsWith('.');
const clip = (text) => (text === undefined ? '(end of file)' : JSON.stringify(text.length > 110 ? `${text.slice(0, 110)}…` : text));

function showDiff(path, repoText, prodText) {
  const dir = mkdtempSync(join(tmpdir(), 'prod-drift-'));
  try {
    const name = posix.basename(path);
    writeFileSync(join(dir, `repo-${name}`), repoText);
    writeFileSync(join(dir, `production-${name}`), prodText);
    try {
      execFileSync('git', ['diff', '--no-index', '--no-color', `repo-${name}`, `production-${name}`], { cwd: dir });
    } catch (error) {
      // git diff exits 1 when the files differ; its output is the diff.
      return error.stdout.toString().split('\n').map((line) => `        ${line}`).join('\n').trimEnd();
    }
    return '';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function checkFunctions(ref, options, out) {
  const repoFiles = listAtRef(ref, FUNCTIONS_DIR).filter((path) => !ignoredRepoFile(path));
  const repoSlugs = new Set(
    repoFiles
      .map((path) => path.slice(FUNCTIONS_DIR.length + 1).split('/'))
      .filter((parts) => parts.length > 1 && !parts[0].startsWith('_'))
      .map((parts) => parts[0]),
  );
  const deployed = await (await api(`/v1/projects/${PROJECT_REF}/functions`)).json();
  const deployedSlugs = new Set(deployed.map((fn) => fn.slug));
  let differences = 0;
  let known = 0;

  out.push('Edge functions');
  for (const fn of [...deployed].sort((a, b) => a.slug.localeCompare(b.slug))) {
    const label = `${fn.slug} (v${fn.version})`;
    if (!repoSlugs.has(fn.slug)) {
      differences++;
      out.push(`  + ${label}: deployed, but not in ${FUNCTIONS_DIR}/`);
      continue;
    }
    let prodFiles;
    try {
      const body = await api(`/v1/projects/${PROJECT_REF}/functions/${encodeURIComponent(fn.slug)}/body`, 'multipart/form-data');
      prodFiles = await readDeployedFiles(body, fn.slug, fn.entrypoint_path);
    } catch (error) {
      differences++;
      out.push(`  ? ${label}: could not read the deployed source (${error.message})`);
      continue;
    }

    const lines = [];
    const prefix = `${FUNCTIONS_DIR}/${fn.slug}/`;
    const repoHere = repoFiles.filter((path) => path.startsWith(prefix));
    for (const [path, prodText] of [...prodFiles].sort(([a], [b]) => a.localeCompare(b))) {
      const shown = path.startsWith(prefix) ? path.slice(prefix.length) : path;
      if (!repoFiles.includes(path)) {
        differences++;
        lines.push(`      only in production: ${shown}`);
        continue;
      }
      const repoText = readAtRef(ref, path);
      const result = compareFile(path, repoText, prodText);
      if (result.status === 'known') {
        known++;
        lines.push(`      ${shown}: known difference, ignored (${result.reason})`);
      } else if (result.status === 'different') {
        differences++;
        lines.push(`      ${shown}: differs from line ${result.line} (repo ${result.repoLines} lines, production ${result.prodLines})`);
        lines.push(`        repo:       ${clip(result.repoLine)}`);
        lines.push(`        production: ${clip(result.prodLine)}`);
        if (options.diff) lines.push(showDiff(path, repoText, prodText));
      }
    }
    for (const path of repoHere) {
      if (prodFiles.has(path)) continue;
      differences++;
      lines.push(`      only in the repo: ${path.slice(prefix.length)} (not deployed, or not imported by the entrypoint)`);
    }

    const drifted = lines.some((line) => !line.includes('known difference'));
    out.push(`  ${drifted ? '≠' : '='} ${label}: ${drifted ? 'differs' : 'matches'}`);
    out.push(...lines);
  }
  for (const slug of [...repoSlugs].sort()) {
    if (deployedSlugs.has(slug)) continue;
    differences++;
    out.push(`  - ${slug}: in ${FUNCTIONS_DIR}/, but not deployed`);
  }
  return { differences, known };
}

async function checkMigrations(ref, out) {
  const repo = listAtRef(ref, MIGRATIONS_DIR).map(parseMigrationFile).filter(Boolean);
  const applied = await (await api(`/v1/projects/${PROJECT_REF}/database/migrations`)).json();
  const result = compareMigrations(repo, applied);
  let differences = 0;

  out.push('', 'Migrations');
  out.push(`  = ${result.matched.length} of ${repo.length} in ${MIGRATIONS_DIR}/ applied under the same version`);
  if (result.baseline.length) {
    out.push(`  · ${result.baseline.length} applied before the first file in ${MIGRATIONS_DIR}/ (the baseline; see supabase/legacy-migrations/)`);
  }
  for (const m of result.renumbered) {
    differences++;
    out.push(`  ~ ${m.name}: repo ${m.repoVersion}, recorded in production as ${m.prodVersion}`);
  }
  for (const m of result.renamed) {
    differences++;
    out.push(`  ~ ${m.version}: named ${m.repoName} in the repo, ${m.prodName} in production`);
  }
  for (const m of result.notApplied) {
    differences++;
    out.push(`  - ${m.version}_${m.name}: in the repo, not in production's history`);
  }
  for (const m of result.notInRepo) {
    differences++;
    out.push(`  + ${m.version}_${m.name}: in production's history, not in the repo`);
  }
  out.push('  (History only: the API does not return what each migration ran, so SQL is not compared.)');
  return { differences };
}

function parseArgs(argv) {
  const options = { ref: 'origin/main', diff: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--diff') options.diff = true;
    else if (arg === '--ref') options.ref = argv[++i];
    else if (arg.startsWith('--ref=')) options.ref = arg.slice('--ref='.length);
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!options.ref) throw new Error('--ref needs a value');
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: SUPABASE_ACCESS_TOKEN=... node scripts/check-prod-drift.mjs [--ref origin/main] [--diff]');
    return 0;
  }
  if (!process.env.SUPABASE_ACCESS_TOKEN) {
    throw new Error('set SUPABASE_ACCESS_TOKEN to a Supabase personal access token');
  }
  let commit;
  try {
    commit = git(['log', '-1', '--format=%h %cs', `${options.ref}^{commit}`, '--']).toString().trim();
  } catch {
    throw new Error(`no such git ref: ${options.ref} (try \`git fetch origin\`)`);
  }

  const out = [`Production (${PROJECT_REF}) compared with ${options.ref} (${commit})`, ''];
  const functions = await checkFunctions(options.ref, options, out);
  const migrations = await checkMigrations(options.ref, out);
  const total = functions.differences + migrations.differences;
  out.push('', total === 0
    ? `No differences${functions.known ? ` (${functions.known} known difference ignored)` : ''}.`
    : `${total} difference${total === 1 ? '' : 's'}${functions.known ? `, plus ${functions.known} known and ignored` : ''}.`);
  console.log(out.join('\n'));
  return total === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(`check-prod-drift: ${error.message}`);
      process.exit(2);
    },
  );
}
