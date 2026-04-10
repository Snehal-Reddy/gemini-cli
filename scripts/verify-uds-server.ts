/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';

async function verify() {
  console.log('Starting CLI...');
  // Use tsx or npm run start to start the CLI
  const child = spawn('npm', ['run', 'start', '--', '--prompt', 'hello'], {
    stdio: 'pipe',
    shell: true,
  });

  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stderr.on('data', (d) => process.stderr.write(d));

  const sessionDir = path.join(os.homedir(), '.gemini', 'sessions');

  let sockFile = null;
  let jsonFile = null;

  // Wait for up to 30 seconds for the files to be created
  for (let i = 0; i < 60; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const files = await fs.readdir(sessionDir);
      sockFile = files.find((f) => f.endsWith('.sock'));
      jsonFile = files.find((f) => f.endsWith('.json'));
      if (sockFile && jsonFile) {
        console.log(`\nFound session files: ${sockFile}, ${jsonFile}`);
        break;
      }
    } catch {
      // dir might not exist yet
    }
  }

  if (!sockFile || !jsonFile) {
    console.error('Session files were not created.');
    child.kill('SIGINT');
    process.exit(1);
  }

  console.log('Sending SIGINT to CLI...');
  child.kill('SIGINT');

  // Wait for files to be deleted
  let filesDeleted = false;
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    try {
      const files = await fs.readdir(sessionDir);
      if (!files.includes(sockFile) && !files.includes(jsonFile)) {
        filesDeleted = true;
        console.log('Session files were successfully deleted on exit.');
        break;
      }
    } catch (e: unknown) {
      if (
        typeof e === 'object' &&
        e !== null &&
        'code' in e &&
        e.code === 'ENOENT'
      ) {
        filesDeleted = true;
        console.log('Session directory deleted or files absent.');
        break;
      }
    }
  }

  if (!filesDeleted) {
    const files = await fs.readdir(sessionDir);
    console.error('Session files were NOT deleted on exit.', files);
    process.exit(1);
  }

  console.log('Verification passed!');
  process.exit(0);
}

verify().catch(console.error);
