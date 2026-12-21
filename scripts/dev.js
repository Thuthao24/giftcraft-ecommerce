const path = require('path');
const { spawn } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function startService(name, cwd, args) {
  const child = spawn(npmCmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
  });
  return child;
}

console.log('Starting GiftCraft Backend (:5000) & Frontend (:5173)...');
const backend = startService('backend', path.join(rootDir, 'backend'), ['run', 'dev']);
const frontend = startService('frontend', path.join(rootDir, 'frontend'), ['run', 'dev']);

function shutdown() {
  backend.kill();
  frontend.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
