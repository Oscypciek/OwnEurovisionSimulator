import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const viteDir = resolve(__dirname, '..');
const distDir = resolve(viteDir, 'dist');
const rootDir = resolve(viteDir, '..');

const REQUIRED_DIST_FILES = ['index.html', 'fan-contest.html', 'data.json', '.nojekyll'];
const CLEANUP_ROOT_DIRS = ['assets', 'js', 'css', 'src'];
const PROTECTED_ROOT_ENTRIES = new Set([
    '.git',
    '.agent',
    '.agents',
    '.codex',
    '.dsh',
    '.gemini',
    '.impeccable',
    '.github',
    'eurovision-vite',
    'cloudflare-worker',
    'README.md',
    'LICENSE',
    '.gitignore'
]);

function fail(message) {
    console.error(`[sync-to-root] ERROR: ${message}`);
    process.exit(1);
}

// 1. Verify required Vite build outputs exist before touching anything in repo root
for (const file of REQUIRED_DIST_FILES) {
    const filePath = resolve(distDir, file);
    if (!existsSync(filePath)) {
        fail(`Missing required build output: ${filePath}. Run "vite build" first.`);
    }
}

// Verify built HTML files reference bundled ./assets/ and not unbuilt /src/ files
for (const htmlFile of ['index.html', 'fan-contest.html']) {
    const html = readFileSync(resolve(distDir, htmlFile), 'utf8');
    if (/(?:src|href)=["']\.?\/src\//i.test(html)) {
        fail(`Built ${htmlFile} still contains unbuilt /src/ references. Aborting sync.`);
    }
    if (!/(?:src|href)=["']\.\/assets\//i.test(html)) {
        fail(`Built ${htmlFile} is missing expected ./assets/ bundle references. Aborting sync.`);
    }
}

const distEntries = readdirSync(distDir);
if (distEntries.length === 0) {
    fail(`Build directory is empty: ${distDir}`);
}

// Guard: never allow dist/ to overwrite any protected root entry
for (const entry of distEntries) {
    if (PROTECTED_ROOT_ENTRIES.has(entry)) {
        fail(`Refusing to overwrite protected root entry "${entry}" from dist/.`);
    }
}

// 2. Delete ONLY old generated build artifacts and legacy unbundled folders in repo root
const removed = [];
for (const dirName of CLEANUP_ROOT_DIRS) {
    if (PROTECTED_ROOT_ENTRIES.has(dirName)) continue;
    const targetPath = resolve(rootDir, dirName);
    if (existsSync(targetPath)) {
        rmSync(targetPath, { recursive: true, force: true });
        removed.push(dirName);
    }
}

// 3. Copy everything from eurovision-vite/dist/ into the repository root (../)
const copied = [];
for (const entry of distEntries) {
    if (PROTECTED_ROOT_ENTRIES.has(entry)) continue;
    const src = resolve(distDir, entry);
    const dest = resolve(rootDir, entry);
    cpSync(src, dest, { recursive: true, force: true });
    copied.push(entry);
}

console.log(`[sync-to-root] Removed old root dirs: ${removed.length ? removed.join(', ') : '(none)'}`);
console.log(`[sync-to-root] Copied to repo root: ${copied.join(', ')}`);
