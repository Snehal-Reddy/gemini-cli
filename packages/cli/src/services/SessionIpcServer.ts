/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import * as net from 'node:net';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';

export interface SessionMetadata {
  sessionId: string;
  pid: number;
  projectPath: string;
  startedAt: string;
}

export class SessionIpcServer {
  private server: net.Server;
  private sessionId: string;
  private projectPath: string;
  private sockPath: string;
  private jsonPath: string;
  private sessionDir: string;
  private isListening: boolean = false;

  constructor(sessionId: string, projectPath: string) {
    this.sessionId = sessionId;
    this.projectPath = projectPath;
    this.sessionDir = path.join(os.homedir(), '.gemini', 'sessions');
    this.sockPath = path.join(this.sessionDir, `session-${sessionId}.sock`);
    this.jsonPath = path.join(this.sessionDir, `session-${sessionId}.json`);

    this.server = net.createServer((socket) => {
      // Handle connections (to be implemented)
      socket.on('error', (err) => {
        // Handle socket errors gracefully
        // eslint-disable-next-line no-console
        console.error(`Socket error: ${err.message}`);
      });
    });

    this.server.on('error', (err) => {
      // eslint-disable-next-line no-console
      console.error(`Session IPC server error: ${err.message}`);
    });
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
          resolve();
        } catch (err) {
          await this.close();
          reject(err);
        }
      });
    });
  }

  async close(): Promise<void> {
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
