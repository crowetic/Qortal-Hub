# Signed macOS universal release candidate

The manual **macOS signed universal release candidate** workflow builds native
Intel and Apple Silicon payloads on GitHub-hosted Macs by default, assembles a universal
app, signs it, submits it to Apple for notarization, validates the app, and
uploads a DMG, ZIP, checksums, source receipt, and updater metadata as workflow
artifacts. It does not create a GitHub Release or publish or deploy anything.
This workflow is unverified until an actual signing run and device testing pass.
The current Electron version requires macOS 13 or later.

## Select a runner

On the Actions tab select **macOS signed universal release candidate** and
**Run workflow**. Keep the trusted ref on `develop` for the fork test.

| ARM backend | Effect |
| --- | --- |
| `github` | Existing hosted build, packaging and tests. No Monsta runner required. |
| `monsta-check` | Validate on Ubuntu, then compile and run a universal probe on Monsta. No signing environment, Hub checkout on Monsta or release artifacts. |
| `monsta` | Require the probe to pass, then use Monsta for ARM64 native build, packaging and ARM64 smoke test. Intel build and smoke test stay on GitHub. |
| `monsta-both` | Route both native builds and both smoke tests to Monsta. Package and notarize on ARM64. |

Release dispatch on the fork is restricted to the owner of
`crowetic/Qortal-Hub`. Re-run as the same owner. Select `github` on a new
dispatch to revert. GitHub queues jobs when the requested runner is offline.
Cancel a queued run before starting another signed candidate.

**Before connecting a runner**, review [GitHub's self-hosted runner guidance](https://docs.github.com/en/actions/reference/security/secure-use#hardening-for-self-hosted-runners).
The owner check applies only to this workflow. Labels and manual dispatch do
not prevent another workflow in a public repository from using the runner.
Keep persistent private builders disconnected from public repositories.
Use isolated disposable workers with restricted network access and a clean
image for each job, or move control to a trusted private repository with its
own permissions and reviewed source pin. A private controller needs its own
workflow configured for that repository. Never register the owner's personal
login or share an admin token with a worker.

For the direct route, jobs require the labels `self-hosted`, `macOS`, `ARM64`
and `monsta`. Provide a dedicated non-root account, Apple developer tools,
CMake and Ninja on PATH. Check Node 22, Python 3.12 and the project's Go
toolchain can be provisioned by the pinned setup actions. The probe checks
basic compiler and packaging tools only. Verify the runner is online and
run `monsta-check` before enabling signing. Intel uses the labels
`self-hosted`, `macOS`, `X64` and `monsta-intel`. Self-hosted jobs use the
preinstalled Node 22, Python 3.12 and Go toolchain from the dedicated
build account. The hosted jobs continue using the setup actions. The emulated ARM jobs allow six
hours for each build and one hour for the smoke test. No jobs publish.

## Shared application build

A GitHub-hosted Linux job builds the web renderer, Capacitor Electron assets,
wallet bundle, desktop TypeScript and preload JavaScript once. Its artifact
contains the generated app and JavaScript only. The Mac packaging job
checks the commit and archive checksum before restoring it. Both native jobs
still compile or restore their own FFmpeg and build their Go and Reticulum
executables. Mac dependencies are installed during packaging, and
Electron Builder prepares each architecture before merging and signing.

The candidate is released to Actions artifacts after its executable,
Electron Framework and native payloads pass architecture checks, and both
Mac jobs pass signature verification, notarization ticket validation,
Gatekeeper assessment and the Electron, SQLite and Sharp smoke test.
Test the downloaded app on both Mac architectures for GUI behavior.

## Reusing native FFmpeg binaries

Monsta keeps the unsigned FFmpeg release binaries, source receipt and licenses
in the dedicated build account. A cache hit checks the recipe, SDK and
compiler key, target architecture and file hashes before restoring the files.
It skips Meson setup and the native FFmpeg build. Developer ID signing,
notarization and execution checks still use the normal candidate workflow.
Only the trusted owner release jobs should write this cache. Checksums catch
corruption within that boundary. The GitHub-hosted path builds from source.

Make, Ninja and CMake already compile independent translation units in
parallel using the guest's CPU count. Much of Autoconf configuration is
sequential. Reusing the verified release output avoids both kinds of work.
A first build or a recipe or toolchain change still needs a cold build
unless a verified compatible artifact is available. The ARM64 seed comes
from upstream run 48145963355, which built and tested it on native Apple
Silicon. Its original build receipt is retained. The cache accepts that
specific payload only while the recipe differs by dav1d's Ninja job count.
The two recipe hashes and every payload file are covered by the exception.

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
