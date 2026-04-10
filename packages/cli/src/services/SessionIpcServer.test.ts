/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import { SessionIpcServer } from './SessionIpcServer.js';

describe('SessionIpcServer', () => {
  const sessionId = 'test-session-id';
  const projectPath = '/test/path';
  const sessionDir = path.join(os.homedir(), '.gemini', 'sessions');
  const sockPath = path.join(sessionDir, `session-${sessionId}.sock`);
  const jsonPath = path.join(sessionDir, `session-${sessionId}.json`);
  let server: SessionIpcServer;

  beforeEach(async () => {
    // Ensure clean state
    await fs.unlink(sockPath).catch(() => {});
    await fs.unlink(jsonPath).catch(() => {});
    server = new SessionIpcServer(sessionId, projectPath);
  });

  afterEach(async () => {
    await server.close();
  });

  it('starts the server and creates required files with correct permissions', async () => {
    await server.start();

    // Verify socket file exists and has correct permissions
    const sockStats = await fs.stat(sockPath);
    expect(sockStats.isSocket()).toBe(true);
    // Check if the permission bits equal 0o600
    expect(sockStats.mode & 0o777).toBe(0o600);

    // Verify JSON file exists, has correct content and permissions
    const jsonStats = await fs.stat(jsonPath);
    expect(jsonStats.mode & 0o777).toBe(0o600);

    const jsonContent = await fs.readFile(jsonPath, 'utf8');
    const metadata = JSON.parse(jsonContent);

    expect(metadata.sessionId).toBe(sessionId);
    expect(metadata.pid).toBe(process.pid);
    expect(metadata.projectPath).toBe(projectPath);
    expect(metadata.startedAt).toBeDefined();
    expect(() => new Date(metadata.startedAt)).not.toThrow();
  });

  it('cleans up files on close', async () => {
    await server.start();

    // Verify files exist
    await expect(fs.stat(sockPath)).resolves.toBeDefined();
    await expect(fs.stat(jsonPath)).resolves.toBeDefined();

    await server.close();

    // Verify files are deleted
    await expect(fs.stat(sockPath)).rejects.toThrow('ENOENT');
    await expect(fs.stat(jsonPath)).rejects.toThrow('ENOENT');
  });
});
