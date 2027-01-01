# Working on SVT-AV1 UI

Read the [repository map](docs/00_app_overview.md) and the relevant guide before editing.
Inspect the working tree, including untracked source files. Preserve unrelated changes.

## Development rules

- Make the smallest complete change. Check callers, wire payloads and documented interfaces before removing code. Preserve error reporting and validation at filesystem, HTTP, gRPC and plugin boundaries.
- Use four spaces per indentation level, never tabs. Format only changed code with Prettier, Ruff or rustfmt as appropriate. Keep lockfiles in sync without unrelated upgrades.
- Unless the user explicitly overrides this policy, **do not create or edit test files or run tests**, including smoke checks, API requests or indirect test scripts. Review the diff and describe anything unverified. Report “Tests not run (per instruction).” List updated files and only real manual CLI test commands; say when none are defined.

## Tagging and pushing releases

When the user says “tag <version> and push” or makes an equivalent request, automatically:

1. Identify the previous release tag on the target branch, including prereleases. Review the commits and diff from that tag through the changes intended for this release.
2. Replace [RELEASE_NOTES.md](docs/RELEASE_NOTES.md) with a `## Changes since <previous-tag>` heading and brief, user-facing bullets covering only this release. Highlight breaking changes and required upgrade steps. Do not append earlier notes, copy the commit log or list build artifacts. GitHub already lists the release assets.
3. Commit the notes before creating the requested tag so the [publish workflow](.github/workflows/publish-release.yml) reads them from the tagged commit. Use the local `bash release.sh` helper to push and wait for publication on the release Mac. It pushes all pending tags, so check that only intended tags will be published.

## Where changes belong

- [WebUI](app/): React Router SPA, MUI and TanStack Query. Start with [routes](app/routes.ts), [editors](app/insert/) and [models](app/models/). Use the [shared API client](app/hooks/api.tsx) with manager-relative paths such as `task/waiting`; nginx and Vite preserve the `/web` prefix. Settings writes replace whole objects. Never submit partial screen defaults.
- [Manager](manager/): one FastAPI process owns SQLite, scheduling, provider credentials, the fleet CA and publication. [HTTP](manager/app.py) and [Fleet](manager/fleet.py) share the same [queue](manager/queue.py). Keep blocking work off the event loop and SQLite writes on it. Never hold a database transaction across an await.
- [Storage](manager/storage.py): stable v5 (schema v9) is the upgrade baseline. For every subsequent schema change, add a versioned, transactional migration patch that upgrades existing databases in place without data loss, and update the transactional initializer for empty databases (including debug mode) to match. Preserve the shared UID sequence and matching column order of the two waiting tables. Never reset user data or require a fresh volume to upgrade.
- [Fleet contract](fleet.proto): the [Rust client](worker/src/identity.rs) and Python handlers use the same three unary paths and one protobuf string field. There is no code generation. Update both ends, [JSON models](manager/models.py) and the [protocol guide](docs/07_fleet_protocol.md) together. Preserve pinned TLS enrollment and mTLS control.
- [Worker](worker/src/): keep the binary small. Use the client-only transport, asynchronous child processes and blocking pool for file hashing, discovery and inference. Keep heavy runtimes in [separate plugins](inference/) behind [the C ABI](inference/svt.h). Coordinate ABI changes across the Rust host, llama.cpp and MLX.

## Invariants and deployment

- A UID survives retries; a lease identifies one attempt. Before dispatch, compare checksums of manager and mapped worker inputs. Workers write only lease-specific staging files. The manager alone validates, publishes and optionally removes sources. Preserve [dependencies, pause and recovery](docs/06_manager_queue.md) and [scheduling constraints](docs/14_eta_scheduling.md).
- Keep API keys on the manager. Never commit or expose manager data, pairing tokens, logs or worker credentials. A source-built worker can store its identity **inside the Cargo target directory**. Use a separate target directory for size measurements; do not clean an identity directory.
- Only the published [AIO and manager images](README.md#official-manager-images) are official manager deployments. The worker image cannot serve the UI or API. [Local manager and Vite runs](README.md#local-manager-for-testing-and-debugging-only) are for testing and debugging only. Never start them against production data.
- Keep [Compose](compose/), [image stages](docker/Dockerfile), [release packaging](.github/workflows/publish-release.yml) and [deployment docs](docs/13_deployment.md) aligned. The Dockerfile copies prebuilt artifacts; ship the worker executable, not its Cargo directory or identity.
