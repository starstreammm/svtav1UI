## Changes since v5.0.0-rc1

- **Upgrade the manager and workers together.** Input verification now compares only the first 3 MiB of each file. Mixed versions can reject larger files, and changes beyond that prefix are not detected.
- **The manager no longer imports v6 databases.** Existing v7 installations can keep their database, fleet CA and worker identities. For v6 or earlier, finish pending jobs, record settings and back up the old volumes. Start with a fresh manager volume, pair workers again and restore settings manually. AIO also needs a fresh worker identity volume.
- Video encoding and subtitle recognition can now run in parallel. Choose a worker for each stage, including translation, and retry failures independently. Automatic source deletion waits for both the video and original subtitles to be saved.
- Browse folders on the manager and worker when configuring shared paths. Saving new or changed mappings requires an online worker to verify access. macOS and Windows workers now handle equivalent Unicode spellings in filenames.
- Import and export device settings as JSON without sharing API keys. On the dashboard, click a running task to inspect its settings or use the arrow beside its progress to view live details and cancel it.
- The dashboard and worker heartbeats update every 833 ms instead of every three seconds. In AIO, the worker and FFmpeg run at lower CPU priority to keep the manager responsive.
- **Install inference plugins beside the worker executable.** For MLX on Apple silicon, run `sh download-mlx-metallib.sh` in that directory before starting the worker. The Metal shader is no longer bundled.
