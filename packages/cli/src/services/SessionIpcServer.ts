/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import * as net from 'node:net';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { EventEmitter } from 'node:events';
import {
  coreEvents,
  CoreEvent,
  type AgentSession,
  type SerializableConfirmationDetails,
} from '@google/gemini-cli-core';
import type { IpcPayload } from './ipcProtocolTypes.js';

export interface SessionMetadata {
  sessionId: string;
  pid: number;
  projectPath: string;
  startedAt: string;
}

export interface HydrationDataProvider {
  getState(): string;
  getGoalSummary(): string;
  getRecentHistory(): Array<{ role: string; content: string }>;
  getConfirmationDetails?():
    | { callId: string; details: SerializableConfirmationDetails }
    | undefined;
}

let activeSessionIpcServer: SessionIpcServer | undefined;

export function getActiveSessionIpcServer(): SessionIpcServer | undefined {
  return activeSessionIpcServer;
}

export class SessionIpcServer extends EventEmitter {
  private server: net.Server;
  private sessionId: string;
  private projectPath: string;
  private sockPath: string;
  private jsonPath: string;
  private sessionDir: string;
  private isListening: boolean = false;
  private clients: Set<net.Socket> = new Set();
  private unhydratedClients: Set<net.Socket> = new Set();
  private hydrationProvider?: HydrationDataProvider;
  private activeAgentSession?: AgentSession;

  private onStateChangeBound = this.onStateChange.bind(this);

  constructor(
    sessionId: string,
    projectPath: string,
    hydrationProvider?: HydrationDataProvider,
  ) {
    super();
    this.sessionId = sessionId;
    this.projectPath = projectPath;
    this.hydrationProvider = hydrationProvider;
    this.sessionDir = path.join(os.homedir(), '.gemini', 'sessions');
    this.sockPath = path.join(this.sessionDir, `session-${sessionId}.sock`);
    this.jsonPath = path.join(this.sessionDir, `session-${sessionId}.json`);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    activeSessionIpcServer = this;

    this.server = net.createServer((socket) => {
      this.clients.add(socket);

      if (this.hydrationProvider) {
        this.sendHydration(socket);
      } else {
        this.unhydratedClients.add(socket);
      }

      let buffer = '';
      socket.on('data', (data) => {
        buffer += data.toString();
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (line.trim()) {
            try {
              // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
              const parsed = JSON.parse(line) as IpcPayload;
              this.emit('message', parsed, socket);
              if (parsed.type === 'PROVIDE_INPUT') {
                this.emit('PROVIDE_INPUT', parsed);
              } else if (parsed.type === 'COMMAND') {
                this.emit('COMMAND', parsed);
                if (parsed.action === 'CANCEL_TASK') {
                  this.activeAgentSession?.cancelCurrentTask();
                }
              }
            } catch {
              // Ignore parse errors from invalid input
            }
          }
        }
      });

      socket.on('close', () => {
        this.clients.delete(socket);
        this.unhydratedClients.delete(socket);
      });

      socket.on('error', (err) => {
        // Handle socket errors gracefully
        // eslint-disable-next-line no-console
        console.error(`Socket error: ${err.message}`);
        this.clients.delete(socket);
        this.unhydratedClients.delete(socket);
      });
    });

    this.server.on('error', (err) => {
      // eslint-disable-next-line no-console
      console.error(`Session IPC server error: ${err.message}`);
    });
  }

  private sendHydration(socket: net.Socket): void {
    if (!this.hydrationProvider) return;
    const confirmation = this.hydrationProvider.getConfirmationDetails?.();
    const payload: IpcPayload = {
      type: 'HYDRATION_SYNC',
      state: this.hydrationProvider.getState(),
      goalSummary: this.hydrationProvider.getGoalSummary(),
      recentHistory: this.hydrationProvider.getRecentHistory(),
      ...(confirmation && { confirmation }),
    };
    socket.write(JSON.stringify(payload) + '\n');
  }

  setAgentSession(session: AgentSession): void {
    this.activeAgentSession = session;
  }

  setHydrationProvider(provider: HydrationDataProvider): void {
    this.hydrationProvider = provider;

    // Hydrate any clients that connected before the provider was ready
    for (const socket of this.unhydratedClients) {
      if (!socket.destroyed) {
        this.sendHydration(socket);
      }
    }
    this.unhydratedClients.clear();
  }

  async start(): Promise<void> {
    await fs.mkdir(this.sessionDir, { recursive: true });

    // Clean up existing socket if it exists
    try {
      await fs.unlink(this.sockPath);
    } catch (err) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        err.code === 'ENOENT'
      ) {
        // ignore
      } else {
        throw err;
      }
    }

    return new Promise((resolve, reject) => {
      const onError = (err: Error) => {
        reject(err);
      };

      this.server.once('error', onError);

      this.server.listen(this.sockPath, async () => {
        this.server.off('error', onError);
        this.isListening = true;

        try {
          // Set 0600 permissions on the socket
          await fs.chmod(this.sockPath, 0o600);

          // Write metadata file
          const metadata: SessionMetadata = {
            sessionId: this.sessionId,
            pid: process.pid,
            projectPath: this.projectPath,
            startedAt: new Date().toISOString(),
          };

          await fs.writeFile(this.jsonPath, JSON.stringify(metadata, null, 2), {
            mode: 0o600,
          });

          // Subscribe to core events
          coreEvents.on(CoreEvent.AgentStateChange, this.onStateChangeBound);

          resolve();
        } catch (err) {
          await this.close();
          reject(err);
        }
      });
    });
  }

  broadcast(payload: IpcPayload): void {
    const data = JSON.stringify(payload) + '\n';
    for (const client of this.clients) {
      if (!client.destroyed && !this.unhydratedClients.has(client)) {
        client.write(data);
      }
    }
  }

  private onStateChange(payload: { state: string }): void {
    const confirmation = this.hydrationProvider?.getConfirmationDetails?.();
    this.broadcast({
      type: 'STATE_CHANGE',
      state: payload.state,
      ...(this.hydrationProvider && {
        goalSummary: this.hydrationProvider.getGoalSummary(),
      }),
      ...(confirmation && { confirmation }),
    });
  }

  async close(): Promise<void> {
    coreEvents.off(CoreEvent.AgentStateChange, this.onStateChangeBound);

    for (const client of this.clients) {
      client.destroy();
    }
    this.clients.clear();

    if (this.isListening) {
      await new Promise<void>((resolve) => {
        this.server.close(() => resolve());
      });
      this.isListening = false;
    }

    try {
      await fs.unlink(this.sockPath);
    } catch (err) {
      if (
        !(
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          err.code === 'ENOENT'
        )
      ) {
        // eslint-disable-next-line no-console
        console.error(
          `Failed to delete socket file: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    try {
      await fs.unlink(this.jsonPath);
    } catch (err) {
      if (
        !(
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          err.code === 'ENOENT'
        )
      ) {
        // eslint-disable-next-line no-console
        console.error(
          `Failed to delete JSON metadata file: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }
}
