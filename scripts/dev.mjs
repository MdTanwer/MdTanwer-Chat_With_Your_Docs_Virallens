import { spawn, spawnSync } from 'node:child_process';

const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

function runSync(command, args) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    shell: isWin,
  });
  return result.status ?? 1;
}

function cleanupStaleContainers() {
  // Remove leftover containers from earlier runs/projects without deleting named volumes
  spawnSync(
    'docker',
    ['rm', '-f', 'chatdocs-postgres', 'chatdocs-ollama', 'chatdocs-docling'],
    {
      stdio: 'ignore',
      shell: isWin,
    }
  );
}

function bringInfraDown() {
  console.log('\nStopping Docker Compose services...');
  runSync(pnpmCmd, ['infra:down']);
}

cleanupStaleContainers();

if (runSync(pnpmCmd, ['infra:up']) !== 0) {
  process.exit(1);
}

if (runSync(pnpmCmd, ['ai:pull']) !== 0) {
  bringInfraDown();
  process.exit(1);
}

if (runSync(pnpmCmd, ['db:migrate']) !== 0) {
  bringInfraDown();
  process.exit(1);
}

const appProc = spawn(pnpmCmd, ['dev:app'], {
  stdio: 'inherit',
  shell: isWin,
});

let cleaningUp = false;
function shutdown(exitCode = 0) {
  if (cleaningUp) return;
  cleaningUp = true;

  if (!appProc.killed) {
    appProc.kill('SIGINT');
  }
  bringInfraDown();
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

appProc.on('exit', (code) => {
  shutdown(code ?? 0);
});
