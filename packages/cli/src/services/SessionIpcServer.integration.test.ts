/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import * as net from 'node:net';
import * as path from 'node:path';
import * as os from 'node:os';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SessionIpcServer } from './SessionIpcServer.js';
import type { IpcPayload } from './ipcProtocolTypes.js';

describe('SessionIpcServer Integration', () => {
  let server: SessionIpcServer;
  let client: net.Socket;
  const sessionId = 'test-integration-session';
  const projectPath = '/test/project/path';
  const sockPath = path.join(
    os.homedir(),
    '.gemini',
    'sessions',
    `session-${sessionId}.sock`,
  );

  beforeEach(async () => {
    const hydrationProvider = {
      getState: () => 'RUNNING',
      getGoalSummary: () => 'Integration test goal',
      getRecentHistory: () => [{ role: 'user', content: 'test request' }],
    };
    server = new SessionIpcServer(sessionId, projectPath, hydrationProvider);
    await server.start();
  });

  afterEach(async () => {
    if (client && !client.destroyed) {
      client.destroy();
    }
    await server.close();
  });

  it('connects, receives hydration, broadcasts elicitation, and receives input', async () =>
    new Promise<void>((resolve, reject) => {
      client = net.createConnection(sockPath);

      let buffer = '';
      let receivedHydration = false;

      // Ensure that when the client sends PROVIDE_INPUT, the server emits it.
      server.on('PROVIDE_INPUT', (payload: IpcPayload) => {
        try {
          expect(payload).toEqual({
            type: 'PROVIDE_INPUT',
            content: 'test input response',
          });
          resolve();
        } catch (e) {
          reject(e);
        }
      });

      client.on('data', (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (line.trim()) {
            const parsed = JSON.parse(line) as IpcPayload;

            if (parsed.type === 'HYDRATION_SYNC') {
              expect(parsed.state).toBe('RUNNING');
              expect(parsed.goalSummary).toBe('Integration test goal');
              receivedHydration = true;

              // Now simulate the CLI triggering an elicitation request by broadcasting it
              server.broadcast({
                type: 'ELICITATION_REQUEST',
                prompt: 'Test prompt',
                allowCancel: true,
              });
            } else if (parsed.type === 'ELICITATION_REQUEST') {
              expect(parsed.prompt).toBe('Test prompt');
              expect(receivedHydration).toBe(true);

              // Reply with provide_input
              client.write(
                JSON.stringify({
                  type: 'PROVIDE_INPUT',
                  content: 'test input response',
                }) + '\n',
              );
            }
          }
        }
      });

      client.on('error', reject);
    }));
});
