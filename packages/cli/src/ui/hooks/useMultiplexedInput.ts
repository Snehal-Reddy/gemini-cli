/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import { useEffect, useState } from 'react';
import { getActiveSessionIpcServer } from '../../services/SessionIpcServer.js';
import type { ProvideInputPayload } from '../../services/ipcProtocolTypes.js';

export function useMultiplexedInput(onSubmit: (text: string) => void) {
  const [shouldUnmount, setShouldUnmount] = useState(false);

  useEffect(() => {
    const server = getActiveSessionIpcServer();
    if (!server) return;

    const handleProvideInput = (payload: ProvideInputPayload) => {
      setShouldUnmount(true);
      // Execute the submission callback programmatically
      // We use a small timeout to allow the React state to update and unmount
      // the local input component first, avoiding race conditions.
      setTimeout(() => {
        onSubmit(payload.content);
      }, 0);
    };

    server.on('PROVIDE_INPUT', handleProvideInput);

    return () => {
      server.off('PROVIDE_INPUT', handleProvideInput);
    };
  }, [onSubmit]);

  return { shouldUnmount };
}
