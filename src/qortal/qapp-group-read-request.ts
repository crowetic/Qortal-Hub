import i18n from '../i18n/i18n';
import { getBaseApiReact } from '../utils/globalApi';
import { codedQortalRequestError } from './qortal-request-errors';

export const isQAppGroupReadAction = (action: unknown) =>
  action === 'GET_GROUP_DATA' || action === 'GET_GROUP_MEMBERS';

const invalid = () =>
  codedQortalRequestError(
    'INVALID_GROUP_READ',
    i18n.t('question:message.generic.provide_group_id', {
      postProcess: 'capitalizeFirstChar',
    })
  );
const failed = () =>
  codedQortalRequestError(
    'GROUP_READ_FAILED',
    i18n.t('question:message.error.fetch_group', {
      postProcess: 'capitalizeFirstChar',
    })
  );

export async function dispatchQAppGroupReadRequest(
  message: Record<string, unknown>,
  dependencies = {
    core: getBaseApiReact,
    fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  }
) {
  const members = message?.action === 'GET_GROUP_MEMBERS';
  const fields = new Set([
    'action',
    'groupId',
    'requestedHandler',
    'isExtension',
    ...(members ? ['limit', 'offset', 'reverse'] : []),
  ]);
  if (
    !message ||
    !isQAppGroupReadAction(message.action) ||
    Object.keys(message).some((key) => !fields.has(key)) ||
    !Number.isSafeInteger(message.groupId) ||
    Number(message.groupId) < 1 ||
    Number(message.groupId) > 2147483647
  )
    throw invalid();
  const limit = message.limit ?? 0;
  const offset = message.offset ?? 0;
  const reverse = message.reverse ?? false;
  if (
    members &&
    (!Number.isSafeInteger(limit) ||
      Number(limit) < 0 ||
      Number(limit) > 1000 ||
      !Number.isSafeInteger(offset) ||
      Number(offset) < 0 ||
      Number(offset) > 1000000 ||
      typeof reverse !== 'boolean')
  )
    throw invalid();

  // Core selection belongs to Hub. No URL, credentials or method supplied by
  // a Q-App can change this narrow public GET endpoint.
  const path = members
    ? `/groups/members/${message.groupId}?limit=${limit}&offset=${offset}&reverse=${reverse}`
    : `/groups/${message.groupId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await dependencies.fetch(
      dependencies.core().replace(/\/$/, '') + path,
      {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      }
    );
    if (!response.ok || !response.body) throw failed();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0,
      text = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 2 * 1024 * 1024) {
          controller.abort();
          await reader.cancel();
          throw failed();
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    const result = JSON.parse(text + decoder.decode());
    if (
      !result ||
      typeof result !== 'object' ||
      Array.isArray(result) ||
      result.error ||
      (!members && result.groupId !== message.groupId) ||
      (members &&
        (!Array.isArray(result.members) ||
          (limit === 0 &&
            (result.members.length > 1000 ||
              result.memberCount !== result.members.length))))
    )
      throw failed();
    return result;
  } catch {
    throw failed();
  } finally {
    clearTimeout(timer);
  }
}
