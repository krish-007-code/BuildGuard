import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const backendDir = resolve(rootDir, 'backend');
const frontendDir = resolve(rootDir, 'frontend');

const isWin = process.platform === 'win32';
const venvPython = resolve(
  backendDir,
  isWin ? '.venv/Scripts/python.exe' : '.venv/bin/python'
);
const pythonExe = existsSync(venvPython) ? venvPython : 'python';
const npmBin = isWin ? 'npm.cmd' : 'npm';

const cmd = process.argv[2] || 'all';

function runStep(label, exe, args, cwd) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(exe, args, {
    cwd,
    stdio: 'inherit',
    shell: isWin && exe.endsWith('.cmd'),
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

if (cmd === 'lint' || cmd === 'all') {
  runStep('Backend lint (ruff check)', pythonExe, ['-m', 'ruff', 'check', 'app', 'tests'], backendDir);
  runStep('Frontend lint (eslint)', npmBin, ['run', 'lint'], frontendDir);
}

if (cmd === 'typecheck' || cmd === 'all') {
  runStep('Backend typecheck (mypy)', pythonExe, ['-m', 'mypy', 'app'], backendDir);
  runStep('Frontend typecheck (tsc)', npmBin, ['run', 'typecheck'], frontendDir);
}

if (cmd === 'test' || cmd === 'all') {
  runStep('Backend tests (pytest)', pythonExe, ['-m', 'pytest', '-q'], backendDir);
  runStep('Frontend tests (vitest)', npmBin, ['run', 'test'], frontendDir);
}

if (cmd === 'build' || cmd === 'all') {
  runStep('Frontend production build', npmBin, ['run', 'build'], frontendDir);
}
