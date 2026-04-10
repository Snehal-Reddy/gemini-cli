/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as path from 'node:path';
import * as os from 'node:os';
import * as fs from 'node:fs/promises';
import * as net from 'node:net';
import { SessionIpcServer } from './SessionIpcServer.js';
import { coreEvents } from '@google/gemini-cli-core/src/utils/events.js';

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

  it('broadcasts STATE_CHANGE and OUTPUT events to connected clients', async () => {
    await server.start();

    const client = net.createConnection(sockPath);

    // Create a promise to collect data
    const dataPromise = new Promise<string[]>((resolve) => {
      const received: string[] = [];
      let buffer = '';
      client.on('data', (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        // The last element is either empty string (if ends with \n) or partial message
        buffer = lines.pop() || '';
        received.push(...lines);

        // 1 hydration + 2 events
        if (received.length === 3) {
          resolve(received);
        }
      });
    });

    // Wait for the client connection to be established
    await new Promise<void>((resolve) => {
      client.once('connect', () => resolve());
    });

    // Wait a brief moment to ensure the server socket handler adds the client
    await new Promise((r) => setTimeout(r, 50));

    // Emit events via coreEvents
    coreEvents.emitAgentStateChange('RUNNING');
    coreEvents.emitOutput(false, 'Applying fix to auth.ts...');

    const receivedLines = await dataPromise;
    client.end();

    expect(receivedLines).toHaveLength(3);

    const hydrationObj = JSON.parse(receivedLines[0]);
    expect(hydrationObj).toEqual({
      type: 'HYDRATION_SYNC',
      state: 'STARTING',
      goalSummary: '',
      recentHistory: [],
    });

    const stateChangeObj = JSON.parse(receivedLines[1]);
    expect(stateChangeObj).toEqual({
      type: 'STATE_CHANGE',
      state: 'RUNNING',
    });

    const outputObj = JSON.parse(receivedLines[2]);
    expect(outputObj).toEqual({
      type: 'OUTPUT',
      source: 'agent',
      content: 'Applying fix to auth.ts...',
    });
  });

  it('sends HYDRATION_SYNC with data from HydrationDataProvider when a client connects', async () => {
    server.setHydrationProvider({
      getState: () => 'WAITING_FOR_INPUT',
      getGoalSummary: () => 'Fix auth bug',
      getRecentHistory: () => [{ role: 'user', content: 'hello' }],
    });

    await server.start();

    const client = net.createConnection(sockPath);

    const dataPromise = new Promise<string[]>((resolve) => {
      const received: string[] = [];
      let buffer = '';
      client.on('data', (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        received.push(...lines);

        if (received.length === 1) {
          resolve(received);
        }
      });
    });

    await new Promise<void>((resolve) => {
      client.once('connect', () => resolve());
    });

    const receivedLines = await dataPromise;
    client.end();

    expect(receivedLines).toHaveLength(1);

    const hydrationObj = JSON.parse(receivedLines[0]);
    expect(hydrationObj).toEqual({
      type: 'HYDRATION_SYNC',
      state: 'WAITING_FOR_INPUT',
      goalSummary: 'Fix auth bug',
      recentHistory: [{ role: 'user', content: 'hello' }],
    });
  });

  it('calls cancelCurrentTask on the active AgentSession when a CANCEL_TASK command is received', async () => {
    // Create a mock AgentSession
     
    const mockAgentSession = {
      cancelCurrentTask: vi.fn(),
    } as unknown as import('@google/gemini-cli-core/src/agent/agent-session.js').AgentSession;

    server.setAgentSession(mockAgentSession);

    await server.start();
    const client = net.createConnection(sockPath);

    // Wait for the client connection to be established
    await new Promise<void>((resolve) => {
      client.once('connect', () => resolve());
    });

    // Send a COMMAND payload with action CANCEL_TASK
    client.write(
      JSON.stringify({ type: 'COMMAND', action: 'CANCEL_TASK' }) + '\n',
    );

    // Wait a brief moment to allow the server to parse and process the message
    await new Promise((r) => setTimeout(r, 50));

    expect(mockAgentSession.cancelCurrentTask).toHaveBeenCalled();

    client.end();
  });
});
