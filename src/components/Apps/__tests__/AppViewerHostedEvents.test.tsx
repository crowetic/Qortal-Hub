import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'https://core.example',
}));
vi.mock('../../../qortal/get', () => ({ saveFile: vi.fn() }));
vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'https://selected-core.example',
}));
vi.mock('../../Theme/ThemeContext', () => ({
  useThemeContext: () => ({ themeMode: 'dark' }),
}));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ i18n: { language: 'en' }, t: (key: string) => key }),
}));

// Keep the real hook: AppViewer initially has no URL or iframe. A hook mock
// would hide whether the subscription survives that first render.
import { AppViewer } from '../AppViewer';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('forwards owner-scoped hosted events after the iframe mounts asynchronously', async () => {
  const listeners = new Map<string, (payload: any) => void>();
  const off = vi.fn();
  const subscribe = (channel: string) =>
    vi.fn((listener) => {
      listeners.set(channel, listener);
      return off;
    });
  vi.stubGlobal('hubHosted', true);
  vi.stubGlobal('electronAPI', {
    onQAppReticulumEvent: subscribe('rns'),
    onPrivateChannelEvent: subscribe('private'),
    onQAppMoqEvent: subscribe('moq'),
    qappGuestRelease: vi.fn().mockResolvedValue(true),
  });
  const app = { tabId: 'hotel', name: 'Hotel-Demo', service: 'WEBSITE' };
  const { container, unmount } = render(
    <AppViewer app={app} isDevMode={false} />
  );
  await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
  await waitFor(() => expect(listeners.has('rns')).toBe(true));
  const frame = container.querySelector('iframe')!;
  const post = vi.spyOn(frame.contentWindow!, 'postMessage');
  const reply = {
    ownerKey: 'hotel\u0000WEBSITE\u0000hotel-demo',
    connectionId: 'logical-hotel',
    action: 'RNS_MESSAGE',
    payload: { type: 'INC_WELCOME' },
  };
  act(() => listeners.get('rns')!({ ...reply, ownerKey: 'other-tab' }));
  expect(post).not.toHaveBeenCalled();
  act(() => listeners.get('rns')!(reply));
  expect(post).toHaveBeenLastCalledWith(
    {
      action: reply.action,
      connectionId: reply.connectionId,
      payload: reply.payload,
      requestedHandler: 'UI',
    },
    'https://core.example'
  );
  act(() =>
    listeners.get('private')!({
      ...reply,
      action: 'PRIVATE_CHANNEL_STATE',
      channelId: 'private-1',
      state: 'OPEN',
    })
  );
  expect(post).toHaveBeenLastCalledWith(
    expect.objectContaining({ channelId: 'private-1', state: 'OPEN' }),
    'https://core.example'
  );
  act(() =>
    listeners.get('moq')!({
      ...reply,
      action: 'MOQ_STATE',
      sessionId: 'moq-1',
      state: 'OPEN',
    })
  );
  expect(post).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: 'moq-1', state: 'OPEN' }),
    'https://core.example'
  );
  // Resolve the live iframe origin at delivery, retaining the shell-origin
  // exclusion even when its src changes without changing the owning tab.
  frame.src = `${location.origin}/unexpected-shell-frame`;
  const shellPost = vi.spyOn(frame.contentWindow!, 'postMessage');
  act(() => listeners.get('rns')!(reply));
  expect(shellPost).not.toHaveBeenCalled();
  frame.src = 'https://other-core.example/render/WEBSITE/Hotel-Demo';
  const movedPost = vi.spyOn(frame.contentWindow!, 'postMessage');
  act(() => listeners.get('rns')!(reply));
  expect(movedPost).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'RNS_MESSAGE' }),
    'https://other-core.example'
  );
  post.mockClear();
  unmount();
  expect(off).toHaveBeenCalledTimes(3);
  act(() => listeners.get('rns')!(reply));
  expect(post).not.toHaveBeenCalled();
});

it('routes native group reads from the owning Q-App frame through Hub Core selection', async () => {
  vi.stubGlobal('hubHosted', true);
  const fetch = vi.fn().mockImplementation(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes('/members/')
            ? { memberCount: 0, adminCount: 0, members: [] }
            : {
                groupId: Number(url.split('/').at(-1)),
                groupName: 'Verified group',
              }
        )
      )
  );
  vi.stubGlobal('fetch', fetch);
  const { container } = render(
    <AppViewer
      app={{ tabId: 'hotel', name: 'Hotel-Demo', service: 'WEBSITE' }}
      isDevMode={false}
    />
  );
  await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
  const frame = container.querySelector('iframe')!;
  const send = (
    groupId: number,
    source = frame.contentWindow,
    origin = 'https://core.example'
  ) => {
    const port = { postMessage: vi.fn() };
    window.dispatchEvent(
      new MessageEvent('message', {
        source,
        origin,
        ports: [port as unknown as MessagePort],
        data: { requestedHandler: 'UI', action: 'GET_GROUP_DATA', groupId },
      })
    );
    return port;
  };
  send(1217, window);
  send(1217, frame.contentWindow, 'https://untrusted.example');
  expect(fetch).not.toHaveBeenCalled();
  const first = send(1217),
    second = send(1219);
  await waitFor(() =>
    expect(first.postMessage).toHaveBeenCalledWith({
      result: { groupId: 1217, groupName: 'Verified group' },
      error: null,
    })
  );
  await waitFor(() =>
    expect(second.postMessage).toHaveBeenCalledWith({
      result: { groupId: 1219, groupName: 'Verified group' },
      error: null,
    })
  );
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://selected-core.example/groups/1217',
    'https://selected-core.example/groups/1219',
  ]);
  fetch.mockRejectedValueOnce(new Error('private upstream error'));
  const failure = send(1220);
  await waitFor(() =>
    expect(failure.postMessage).toHaveBeenCalledWith({
      result: null,
      error: expect.objectContaining({ code: 'GROUP_READ_FAILED' }),
    })
  );
});
