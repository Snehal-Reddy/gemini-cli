# Gemini CLI Session Manager: IPC Protocol & Architecture

## 1. Overview

This document outlines the architecture and communication protocol for external
applications (like a Rust-based TUI with Google Chat orchestrator) to monitor
and interact with active Gemini CLI sessions.

The architecture uses a **Discovery via Unix Domain Sockets (UDS)** topology.
The Gemini CLI acts as the server (host), and the Session Manager acts as the
client. Communication is achieved via a lightweight **Line-Delimited JSON
(JSONL)** protocol.

## 2. Discovery Mechanism

Because a user can run multiple Gemini CLI sessions concurrently across
different terminal windows, the Session Manager must be able to discover them
dynamically.

### The Socket Graveyard

1. **Directory**: All session data is stored in a predictable directory,
   typically `~/.gemini/sessions/`.
2. **Startup**: When a Gemini CLI session boots, it creates two files in this
   directory using its Process ID (PID) or a unique Session ID:
   - `session-<id>.sock`: The Unix Domain Socket for live IPC communication.
   - `session-<id>.json`: A static metadata file.
3. **Metadata File**: The `.json` file contains static data so the Manager UI
   can populate its list without connecting to the socket.
   ```json
   {
     "sessionId": "abc-123",
     "pid": 9876,
     "projectPath": "/path/to/project",
     "startedAt": "2026-04-10T10:00:00Z"
   }
   ```
4. **Cleanup**: Upon graceful exit, the Gemini CLI deletes its `.sock` and
   `.json` files. If the CLI crashes, the files remain as "stale."
5. **Manager Discovery**: The Session Manager polls/watches
   `~/.gemini/sessions/`. It reads the `.json` files to list active sessions. If
   it tries to connect to a `.sock` and the connection is refused, it assumes
   the session crashed and deletes the stale `.sock` and `.json` files.

## 3. Communication Protocol (JSONL over UDS)

Once the Manager connects to a session's `.sock`, communication occurs over a
bi-directional TCP-like stream. The transport protocol is JSONL (JSON Lines).
Every newline (`\n`) delimits a complete JSON object.

### 3.1. State Hydration (CLI -> Manager)

As soon as the Manager connects, the Gemini CLI flushes a hydration payload so
the Manager can catch up on the current state.

```json
{
  "type": "HYDRATION_SYNC",
  "state": "WAITING_FOR_INPUT",
  "goalSummary": "Fixing the auth.ts bug",
  "recentHistory": [
    { "role": "user", "content": "Fix the bug in auth.ts" },
    {
      "role": "agent",
      "content": "I have found the issue. Should I apply the fix?"
    }
  ]
}
```

_Valid States: `STARTING`, `RUNNING`, `THINKING`, `WAITING_FOR_INPUT`, `IDLE`,
`COMPLETED`._

### 3.2. Real-Time Event Stream (CLI -> Manager)

After hydration, the CLI streams state changes and outputs as they happen.

**State Change:**

```json
{
  "type": "STATE_CHANGE",
  "state": "RUNNING",
  "goalSummary": "Fixing the auth.ts bug"
}
```

_Note: `goalSummary` is optional in a `STATE_CHANGE` event, but it is typically
provided so that the Manager can pick up dynamic changes to the session's
overall goal._

**New Output (Terminal Output / Agent Messages):**

```json
{
  "type": "OUTPUT",
  "source": "agent",
  "content": "Applying fix to auth.ts..."
}
```

**Elicitation Request (CLI needs user input):**

```json
{
  "type": "ELICITATION_REQUEST",
  "prompt": "Do you want to run the tests now?",
  "allowCancel": true
}
```

### 3.3. Remote Control & Input (Manager -> CLI)

The Manager can send commands to the CLI via the socket.

**Providing User Input:** When the CLI is in `WAITING_FOR_INPUT`, the Manager
can provide the answer.

```json
{
  "type": "PROVIDE_INPUT",
  "content": "Yes, run the tests."
}
```

**Sending a Command (e.g., Cancel):**

```json
{
  "type": "COMMAND",
  "action": "CANCEL_TASK"
}
```

## 4. Input Multiplexing & Terminal Sync

When the Gemini CLI pauses for user input (e.g., waiting on `stdin`), it uses an
`InputMultiplexer`.

1. The CLI awaits `Promise.race([LocalTerminalInput, RemoteSocketInput])`.
2. If the user types in their local terminal, the local promise resolves, and
   the CLI proceeds. It optionally broadcasts the input to the Manager so the
   remote UI updates.
3. If the Manager sends a `PROVIDE_INPUT` payload, the remote promise resolves.
4. **Terminal Echo**: To ensure the local terminal doesn't look broken when a
   remote input is received, the CLI intercepts the remote input and prints it
   to the local `stdout` (e.g., `> [Remote Input]: Yes, run the tests.`), and
   then continues execution as if the user typed it locally.

## 5. Security & Isolation

- **Permissions**: The Unix Domain Sockets are created with restricted file
  permissions (`0600`), ensuring only processes owned by the same user can
  connect.
- **Portability**: UDS avoids port exhaustion and port-collision issues that
  HTTP/WebSocket servers might encounter when running 15+ sessions. ix Domain
  Sockets are created with restricted file permissions (`0600`), ensuring only
  processes owned by the same user can connect.
- **Portability**: UDS avoids port exhaustion and port-collision issues that
  HTTP/WebSocket servers might encounter when running 15+ sessions.
