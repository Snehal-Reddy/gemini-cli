/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */
import type React from 'react';
import { act } from 'react';
import { useMultiplexedInput } from './useMultiplexedInput.js';
import { SessionIpcServer } from '../../services/SessionIpcServer.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders } from '../../test-utils/render.js';
import { waitFor } from '../../test-utils/async.js';
import { Text } from 'ink';

// A dummy component to test the hook
const DummyInput: React.FC<{ onSubmit: (text: string) => void }> = ({
  onSubmit,
}) => {
  const { shouldUnmount } = useMultiplexedInput(onSubmit);

  if (shouldUnmount) {
    return <Text>Unmounted</Text>;
  }

  return <Text>Mounted</Text>;
};

describe('useMultiplexedInput', () => {
  let server: SessionIpcServer;

  beforeEach(() => {
    server = new SessionIpcServer('test-session', '/test/path');
    vi.useFakeTimers();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await server.close();
  });

  it('sets shouldUnmount to true and calls onSubmit when PROVIDE_INPUT is emitted', async () => {
    const onSubmit = vi.fn();
    const { lastFrame } = await renderWithProviders(
      <DummyInput onSubmit={onSubmit} />,
      {},
    );

    // Initial render should say "Mounted"
    expect(lastFrame()).toContain('Mounted');

    // Emit the event from the server
    act(() => {
      server.emit('PROVIDE_INPUT', {
        type: 'PROVIDE_INPUT',
        content: 'hello remote',
      });
    });

    // Run timers for the setTimeout in the hook
    act(() => {
      vi.runAllTimers();
    });

    // The hook should have unmounted the component (now says Unmounted)
    await waitFor(() => {
      expect(lastFrame()).toContain('Unmounted');
    });

    // onSubmit should have been called with the remote content
    expect(onSubmit).toHaveBeenCalledWith('hello remote');
  });
});
