# Native Q-App group reads

Hosted Q-Apps can read group data through `qortalRequest` without issuing HTTP
requests from their sandboxed document:

```js
const group = await qortalRequest({ action: 'GET_GROUP_DATA', groupId: 1217 });
const members = await qortalRequest({
  action: 'GET_GROUP_MEMBERS',
  groupId: 1217,
  limit: 0,
  offset: 0,
  reverse: false,
});
```

The current Core-injected bridge forwards these actions to its parent UI using
a transferred MessagePort. Hub's existing trusted-frame/origin gate admits only
the owning Q-App frame. These renderer handlers do not require a daemon update,
Reticulum destination, wallet signature or blockchain transaction. They expose
public group information only; they do not enroll accounts or grant permissions.

Hub chooses its configured Core. The Q-App cannot supply a URL, method, headers,
credentials or API key. `groupId` must be an integer from 1 to 2147483647.
Member reads accept `limit` from 0 to 1000, `offset` from 0 to 1000000 and a
boolean `reverse`, defaulting to 0/0/false. A complete `limit: 0` roster is
bounded to 1000 members and must match Core's member count. The caller must
still verify member/admin counts and its application authorization policy.

Reads use fixed `/groups/<id>` and `/groups/members/<id>` GET paths, no cookies,
no cache or redirects, a streamed 2 MiB response limit and a 10-second abort.
Responses must be valid group objects or member lists. Errors use existing
translated group messages and codes `INVALID_GROUP_READ` / `GROUP_READ_FAILED`;
arbitrary upstream errors and Core configuration are not returned to the frame.
Deduplication includes the complete request payload, including the group ID,
and cleans up success and failure without an unhandled derived rejection.

The hotel demo 0.1.7 uses these actions plus existing `GET_NAME_DATA` and
`GET_ACCOUNT_DATA`. Its native invitation/approval flow is unchanged. The old
direct external-Core fetches failed under QDN's `connect-src 'self'` policy;
neither a permissive CSP nor an HTTP fallback is required by this correction.
Install this Hub frontend before publishing the new Q-App. Other Hub variants
or clients need these actions before they can support that group directory;
this change does not silently update desktop, Go, extension or Core releases.

Verification includes dispatcher validation/stream/timeout tests, the actual
AppViewer/hook owning-frame regression and the Q-App's CSP-constrained browser
workflow. A separate read-only browser comparison uses the real Core-injected
bridge, actual dispatcher and live Core rosters with explicit shell Core/i18n
test adapters. It verifies the request path, not real wallet authentication or
fee-bearing invitation acceptance.

For the existing `hub.qortal.link` deployment, prepare the ordinary package with
the existing hosted build tools and actual public origin/daemon/Core settings.
After explicit authorization, update the frontend on all three web origins while
preserving `hub-config.json`, site ownership/headers and old hashed assets.
Verify the served entry/asset hashes and a fresh Q-App group read. The existing
Hub daemon and incident authority need no restart. Recovery selects the prior
ordinary frontend entry files with their existing owners/modes; keep runtime
identities, settings, databases and previous hashed assets. The prior frontend
does not implement these new read actions, so pair recovery with the previous
Q-App if needed and expect the old group-read limitation to return.
