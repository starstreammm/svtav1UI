## Changes since v5.0.0-rc3

- **Breaking: v5.1.0 requires a fresh manager volume.** The first stable v5 release creates schema v9 in one transaction. It does not import or patch prerelease databases. Finish outstanding work, export device settings, record global settings and provider credentials securely, and back up the stopped volumes. Start with a new manager volume and, for AIO, a new worker identity volume. Re-pair workers and restore settings.
- Linked translations now stay with their waiting media stages without being counted twice. Subtitle-only jobs save beside the source video, and retries keep the linked output name.
- Resuming local translation during busy hours clears an overlapping one-time pause and skips only the current window, even across midnight or a manager restart.
- Temporary output names no longer leave published files hidden on SMB shares. With source deletion enabled, the manager also removes the source’s immediate folder if it is empty.
- Adjust manager logging in **System**. The manager keeps up to seven daily log files. Workers log only with `--debug` and no longer write log files.
