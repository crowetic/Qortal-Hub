import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../utils/globalApi', () => ({
  getBaseApiReact: () => 'https://selected-core.example',
}));
import {
  dispatchQAppGroupReadRequest,
  isQAppGroupReadAction,
} from './qapp-group-read-request';
const info = { groupId: 1217, groupName: 'HTDemo-STAFF' };
const roster = {
  memberCount: 1,
  adminCount: 1,
  members: [{ member: 'Q-public-owner', isAdmin: true }],
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('only serves named public group reads from the Core selected by Hub', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response(JSON.stringify(info)))
    .mockResolvedValueOnce(new Response(JSON.stringify(roster)));
  vi.stubGlobal('fetch', fetch);
  expect(isQAppGroupReadAction('GET_GROUP_DATA')).toBe(true);
  expect(isQAppGroupReadAction('GET_GROUP_MEMBERS')).toBe(true);
  expect(isQAppGroupReadAction('INVITE_TO_GROUP')).toBe(false);
  await expect(
    dispatchQAppGroupReadRequest({
      action: 'GET_GROUP_DATA',
      groupId: 1217,
      requestedHandler: 'UI',
    })
  ).resolves.toEqual(info);
  await expect(
    dispatchQAppGroupReadRequest({
      action: 'GET_GROUP_MEMBERS',
      groupId: 1217,
      limit: 0,
      offset: 0,
      reverse: false,
    })
  ).resolves.toEqual(roster);
  expect(fetch.mock.calls[0][0]).toBe(
    'https://selected-core.example/groups/1217'
  );
  expect(fetch.mock.calls[1][0]).toBe(
    'https://selected-core.example/groups/members/1217?limit=0&offset=0&reverse=false'
  );
  for (const [, options] of fetch.mock.calls)
    expect(options).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
});
it('rejects URL/method/header injection, invalid IDs and invalid pagination before fetching', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const data of [
    { action: 'FETCH', groupId: 1 },
    { action: 'GET_GROUP_DATA', groupId: '1' },
    { action: 'GET_GROUP_DATA', groupId: 0 },
    { action: 'GET_GROUP_DATA', groupId: 2147483648 },
    { action: 'GET_GROUP_DATA', groupId: 1, url: 'https://attacker.example' },
    { action: 'GET_GROUP_DATA', groupId: 1, headers: {} },
    { action: 'GET_GROUP_DATA', groupId: 1, method: 'POST' },
    { action: 'GET_GROUP_MEMBERS', groupId: 1, limit: 1001 },
    { action: 'GET_GROUP_MEMBERS', groupId: 1, offset: -1 },
    { action: 'GET_GROUP_MEMBERS', groupId: 1, reverse: 'true' },
  ])
    await expect(dispatchQAppGroupReadRequest(data)).rejects.toMatchObject({
      code: 'INVALID_GROUP_READ',
    });
  expect(fetch).not.toHaveBeenCalled();
});
it('rejects HTTP failures, malformed/mismatched data and incomplete complete-roster responses', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const response of [
    new Response('{}', { status: 503 }),
    new Response('bad-json'),
    new Response('[]'),
    new Response(JSON.stringify({ groupId: 9 })),
    new Response(JSON.stringify({ error: 42 })),
  ]) {
    fetch.mockResolvedValueOnce(response);
    await expect(
      dispatchQAppGroupReadRequest({ action: 'GET_GROUP_DATA', groupId: 1217 })
    ).rejects.toMatchObject({ code: 'GROUP_READ_FAILED' });
  }
  fetch.mockResolvedValueOnce(
    new Response(JSON.stringify({ ...roster, memberCount: 2 }))
  );
  await expect(
    dispatchQAppGroupReadRequest({
      action: 'GET_GROUP_MEMBERS',
      groupId: 1217,
      limit: 0,
    })
  ).rejects.toMatchObject({ code: 'GROUP_READ_FAILED' });
});
it('caps decoded response bytes and aborts slow Core fetches', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('x'.repeat(2 * 1024 * 1024 + 1)));
  vi.stubGlobal('fetch', fetch);
  await expect(
    dispatchQAppGroupReadRequest({ action: 'GET_GROUP_DATA', groupId: 1217 })
  ).rejects.toMatchObject({ code: 'GROUP_READ_FAILED' });
  vi.useFakeTimers();
  fetch.mockImplementationOnce(
    (_url, { signal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted')))
      )
  );
  const pending = dispatchQAppGroupReadRequest({
    action: 'GET_GROUP_DATA',
    groupId: 1217,
  });
  const rejection = expect(pending).rejects.toMatchObject({
    code: 'GROUP_READ_FAILED',
  });
  await vi.advanceTimersByTimeAsync(10000);
  await rejection;
});
