/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SerializableConfirmationDetails,
  ToolConfirmationOutcome,
  ToolConfirmationPayload,
} from '@google/gemini-cli-core';

export type {
  SerializableConfirmationDetails,
  ToolConfirmationOutcome,
  ToolConfirmationPayload,
};

export interface HydrationSyncPayload {
  type: 'HYDRATION_SYNC';
  state: string;
  goalSummary: string;
  recentHistory: Array<{ role: string; content: string }>;
  confirmation?: {
    callId: string;
    details: SerializableConfirmationDetails;
  };
}

export interface StateChangePayload {
  type: 'STATE_CHANGE';
  state: string;
  goalSummary?: string;
  confirmation?: {
    callId: string;
    details: SerializableConfirmationDetails;
  };
}

export interface OutputPayload {
  type: 'OUTPUT';
  source: string;
  content: string;
}

export interface ElicitationRequestPayload {
  type: 'ELICITATION_REQUEST';
  prompt: string;
  allowCancel: boolean;
}

export interface ProvideInputPayload {
  type: 'PROVIDE_INPUT';
  content: string;
}

export interface ProvideConfirmationPayload {
  type: 'PROVIDE_CONFIRMATION';
  callId: string;
  outcome: 'allow' | 'deny' | 'cancel';
  payload?: ToolConfirmationPayload;
}

export interface CommandPayload {
  type: 'COMMAND';
  action: string;
}

export type IpcPayload =
  | HydrationSyncPayload
  | StateChangePayload
  | OutputPayload
  | ElicitationRequestPayload
  | ProvideInputPayload
  | ProvideConfirmationPayload
  | CommandPayload;
