## Changes since v5.1.0

- **Compose upgrade:** Keep your v5.1.0 volumes and recreate containers with the updated templates. The new `restart: on-failure` policy keeps services stopped after a clean shutdown. Start them manually after a Docker daemon restart.
- **Safe close** finishes active work, keeps waiting tasks queued, then shuts down workers and the manager. You can also stop individual workers from **Device → More → Offline**. Upgrade older foreground workers to enable remote shutdown.
- Review and retry one or all failed stages of a task together. Each successful retry creates a new task without rerunning completed stages.
- Video and photo editors now pair each input with its output. Expand a file to compare settings, edit its output name inline, or rotate selected files together.
- Dashboard counts link directly to queues and history. Video time estimates fluctuate less, and **Not earlier than** shows the earliest possible finish when only some stages have estimates.
