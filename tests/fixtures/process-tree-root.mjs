import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const pidFile = process.argv[2];
const childCode = `
  import { spawn } from 'node:child_process';
  import { writeFileSync } from 'node:fs';
  const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  writeFileSync(process.argv[1], JSON.stringify({ child: process.pid, grandchild: grandchild.pid }));
  setInterval(() => {}, 1000);
`;
const child = spawn(process.execPath, ['--input-type=module', '-e', childCode, pidFile], { stdio: 'ignore' });
writeFileSync(pidFile + '.root', JSON.stringify({ root: process.pid, child: child.pid }));
setInterval(() => {}, 1000);
