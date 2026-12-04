import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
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
const backendOnly = process.argv.includes('--backend-only');

function canBind(port, host) {
  return new Promise((resolvePort) => {
    const srv = net.createServer();
    srv.once('error', () => resolvePort(false));
    srv.once('listening', () => {
      srv.close(() => resolvePort(true));
    });
    srv.listen(port, host);
  });
}

async function isPortFree(port) {
  const v4 = await canBind(port, '127.0.0.1');
  if (!v4) return false;
  const v6 = await canBind(port, '::1');
  return v6;
}

async function pickPort(preferred) {
  for (const p of preferred) {
    if (await isPortFree(p)) return p;
  }
  return preferred[0];
}

const apiPort = Number(process.env.API_PORT || (await pickPort([8000, 8001, 8002])));
const webPort = Number(process.env.WEB_PORT || (await pickPort([5173, 5174, 5175])));

console.log('[BuildGuard] Running Alembic migrations...');
const migrate = spawn(pythonExe, ['-m', 'alembic', 'upgrade', 'head'], {
  cwd: backendDir,
  stdio: 'inherit',
});

migrate.on('exit', (code) => {
  if (code !== 0) {
    console.error(`[BuildGuard] Alembic migration failed with code ${code}`);
    process.exit(code ?? 1);
  }

  console.log(`[BuildGuard] Starting FastAPI backend on http://127.0.0.1:${apiPort} ...`);
  const backendProc = spawn(
    pythonExe,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(apiPort), '--reload'],
    { cwd: backendDir, stdio: 'inherit' }
  );

  let frontendProc = null;
  if (!backendOnly) {
    console.log(`[BuildGuard] Starting Vite frontend on http://localhost:${webPort} ...`);
    frontendProc = spawn(
      npmBin,
      ['run', 'dev', '--', '--port', String(webPort), '--strictPort'],
      {
        cwd: frontendDir,
        stdio: 'inherit',
        shell: isWin,
        env: {
          ...process.env,
          VITE_API_TARGET: `http://127.0.0.1:${apiPort}`,
        },
      }
    );
  }

  const shutdown = () => {
    backendProc.kill();
    frontendProc?.kill();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  backendProc.on('exit', (bCode) => {
    if (bCode && bCode !== 0) {
      frontendProc?.kill();
      process.exit(bCode);
    }
  });
  frontendProc?.on('exit', (fCode) => {
    if (fCode && fCode !== 0) {
      backendProc.kill();
      process.exit(fCode);
    }
  });
});
