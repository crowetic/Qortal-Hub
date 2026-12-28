# Signed macOS universal release candidate

The manual **macOS signed universal release candidate** workflow builds native
Intel and Apple Silicon payloads on GitHub-hosted Macs, assembles a universal
app, signs it, submits it to Apple for notarization, validates the app, and
uploads a DMG, ZIP, checksums, source receipt, and updater metadata as workflow
artifacts. It does not create a GitHub Release or publish or deploy anything.
This workflow is unverified until an actual signing run and device testing pass.
The current Electron version requires macOS 13 or later.

## One-time GitHub setup

Before adding any secrets, create the `macos-release` environment in the
repository's Settings → Environments. Restrict its deployment branches to
trusted `develop` and `master` branches and configure required reviewers if
available for the repository and plan. Limit write access to those branches and
workflow files. Environment branch restrictions are essential: a condition in
the workflow alone cannot protect secrets from a modified workflow. The native
jobs and the packaging job each use this environment and may require separate
approvals. A GitHub environment that is automatically created without branch
restrictions is not protected.

In that environment add these **secrets**:

| Name                          | Value                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `MACOS_CERTIFICATE_BASE64`    | Base64 of the Developer ID Application `.p12` containing the certificate and matching private key |
| `MACOS_CERTIFICATE_PASSWORD`  | Password used to export that `.p12`                                                               |
| `APPLE_ID`                    | Apple ID email for notarization                                                                   |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple app-specific password, not the Apple ID account password                                    |
| `APPLE_TEAM_ID`               | Apple Developer Team ID                                                                           |

Add the environment **variable** `MACOS_SIGNING_IDENTITY` with the full
identity, for example `Developer ID Application: Example (TEAMID)`. On the Mac
that has the identity, list it with `security find-identity -v -p codesigning`.
Make sure the certificate has its matching private key and is valid. To copy the
`.p12` as a single Base64 value on macOS, without printing it in the terminal:

```sh
base64 -i /path/to/developer-id-application.p12 | pbcopy
```

Paste the clipboard into the environment secret. Clear the clipboard afterwards.
Never commit the `.p12`, credentials, or `.env`, paste them in chat, or put them
in workflow artifacts. A separate Developer ID Installer certificate is not
needed for these DMG/ZIP packages.

## Running and evaluating a candidate

The workflow must exist on the repository's default branch before GitHub will
offer manual dispatch. Select the trusted `develop` or `master` ref that contains
the workflow. Approve its environment jobs as configured. The workflow imports
the identity into a temporary keychain only after dependency preparation, and
deletes the keychain after signing. Reticulum is frozen on each matching native
processor with its embedded libraries signed, using the single pinned commit
in the workflow. Changing that pin requires review and a new build.

Download the `macos-universal-candidate-*` artifact and verify `SHA256SUMS`.
The workflow checks both executable architectures, bundled native payloads,
code signatures, notarization and Gatekeeper assessment. Before distribution,
test the downloaded artifact on real Intel and Apple Silicon Macs, including
login, wallet, Reticulum and video functionality; automated checks are not a
substitute for that testing. The candidate retains the normal production updater
configuration. Do not install it on a system where automatic update behavior is
unwanted. The workflow does not verify GUI behavior or support on macOS 12.

Signing credentials are available to code executing in the signing jobs. The
workflow pins GitHub Actions and the Reticulum revision and installs dependencies
before importing the key, but Python/PyInstaller, npm dependencies, runner tools
and build scripts are still part of the trust boundary. An environment approval
does not make compromised build dependencies safe. Protect the account with MFA,
review dependency and workflow changes, and revoke/replace the certificate and
app-specific password if compromise is suspected.
