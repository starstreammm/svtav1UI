# 12 · Certificate authority flow: manager and worker

[Contents](00_app_overview.md) · [Device HTTP API](04_manager_http.md#devices) · [Fleet gRPC API](07_fleet_protocol.md#rpcs) · [Worker identity](08_worker_runtime.md#identity-and-local-state)

The manager creates its own self-signed certificate authority (CA) for workers. nginx passes both gRPC connections through without terminating TLS. **There is no separate CA download endpoint.** The operator transfers the manager's public CA certificate to the worker inside a one-time pairing token. The worker uses that certificate to verify the server *before* sending the pairing secret. After enrollment, both sides authenticate each other using mutual TLS (mTLS).

## Routes and trust boundaries

| Caller → server | Transport and route | What authenticates the request |
| --- | --- | --- |
| WebUI → manager | `POST /web/devices/pair` over HTTP via nginx at `127.0.0.1:38889` in Compose | No application login. Keep this interface private or put it behind an authenticated HTTPS proxy. |
| Worker → manager | TLS `:33300` · `/svt.v5.Fleet/Enroll` | The worker verifies the server against the supplied CA. The manager checks the single-use secret, not a client certificate. |
| Worker → manager | mTLS `:33301` · `/svt.v5.Fleet/Refresh` | The worker presents its existing certificate. The manager verifies the registered identity and authorizes rotation. |
| Worker → manager | mTLS `:33301` · `/svt.v5.Fleet/Heartbeat` | The manager checks the client certificate, device record, serial and inactivity deadline. The worker still verifies the server. |

The worker initiates every connection. It does not expose a certificate service. The fleet CA is independent of any HTTPS proxy you put in front of the WebUI.

In [AIO](13_deployment.md#pairing-and-persistent-state), the [worker launcher](../docker/aio-worker.sh) requests an invitation with the alias **This device** on loopback port 38888 only when the local worker has no saved identity. It appends `@127.0.0.1`, passes the token to `svt-worker pair -` on stdin and renews the invitation while the worker probes its tools. The manager records the alias when it registers the paused device.

## Where certificates and keys live

The table describes normal operation. In [debug mode](../README.md#local-manager-for-testing-and-debugging-only), the manager creates a separate in-memory CA and database and discards both on exit.

| Location | Contents and lifetime |
| --- | --- |
| Manager: `manager/data/authority.pem` | Persistent, unencrypted PKCS#8 CA private key followed by the public CA certificate. Created with mode `0600` if absent. **Never copy this file to a worker.** |
| Manager: Fleet server memory | One server certificate and key issued at each Fleet startup, shared by both gRPC listeners. The public CA stays the same across ordinary restarts. The single pending invitation is in memory and does not survive restart. |
| Manager: `manager/data/queue-v7.sqlite3` | The `devices` and `device_auth` rows bind the UUID to configuration, accepted and pending serials, contact time, expiry and approval state. They do not store the worker's private key. |
| Worker: `svt-worker.json` in `SVT_WORKER_DATA` or beside the executable | Manager host, TLS and mTLS ports, last saved IP, public CA PEM, UUID, client certificate, **client private key** and issuance timing. Keep the directory private. |
| Worker: `svt-worker.state` in the same identity directory | Cached status, UUID and timing for `svt-worker state`. This is not an authentication credential. |

On startup, [authority() and Fleet.start()](../manager/fleet.py) load or create the CA and issue the server certificate. The worker's [connect()](../worker/src/identity.rs) resolves the supplied manager host for routing but checks the fixed TLS name `svt-manager.internal` against the server certificate's DNS subject alternative name. The supplied hostname or IP does **not** replace that TLS name.

## First pairing

```mermaid
sequenceDiagram
    participant UI as WebUI / operator
    participant M as Manager
    participant W as Worker
    UI->>M: POST /web/devices/pair
    M-->>UI: id, code
    UI->>UI: Append @address to code
    Note over UI,M: Check status every second and renew while waiting
    UI->>W: Run svt-worker pair TOKEN
    W->>W: Extract host and secret, decode public CA
    W->>M: TLS on 33300, verify server name and CA
    W->>M: Enroll with secret and inventory
    M->>M: Consume invitation, register paused UUID, issue client key pair
    M-->>W: id, cert, key, last_contact, expires
    UI->>M: POST /web/devices/pair/{id}
    M-->>UI: Paired
    W->>W: Persist identity in worker state directory
    W->>M: mTLS on 33301, present client certificate
    W->>M: Heartbeat
    M->>M: Accept pending serial and update contact
    M-->>W: Timing and Fleet reply
```

1. **Manager:** In **Device → Add device**, the WebUI calls [invite()](../manager/app.py). `Fleet.invite()` replaces any previous invitation, reserves a UUID and returns `secret.base64url(public_CA_DER)` (unpadded). The browser appends `@address` locally. Each one-second status check extends the active invitation for 13 seconds. An expired invitation cannot be renewed. `DELETE /web/devices/pair/{device}` cancels an unused invitation by its ID.
2. **Worker:** Run `svt-worker pair TOKEN` or use `svt-worker pair -` to paste it via stdin. If ports are remapped, append `--port TLS,MTLS` with the external enrollment and control ports respectively. `Credentials::pair` decodes the CA locally. It sends only the secret as `code` alongside `inventory` in the [Enroll envelope](07_fleet_protocol.md#payloads). Obtain the code from a trusted manager: it determines which CA the worker trusts.
3. **Manager:** `Fleet.enroll()` validates the payload and consumes the invitation. `Fleet.credentials()` generates the client key pair **on the manager**, signs the certificate with the worker UUID as its common name, records its serial as `pending` and returns the client certificate and private key over TLS. The worker does not submit a certificate signing request.
4. **Worker:** `Credentials::persist` saves the identity through a temporary file. `Credentials::client` uses the client certificate and key for mTLS. A freshly paired foreground worker can immediately send its first heartbeat without another refresh.
5. **Operator:** Review the new worker's paths and model settings, then choose **Save and start**. Pairing alone does not enable dispatch.

## Reconnect and certificate rotation

On a normal start with saved credentials or a reconnect, [run()](../worker/src/main.rs) calls `Credentials::renew` before starting a new heartbeat session. Refresh sends an empty envelope. The manager reads the UUID and serial from the TLS peer certificate, not from a client-supplied JSON identity.

| Step | Manager: `device_auth` | Worker |
| --- | --- | --- |
| Before rotation | `serial=A`, `pending=NULL` | Holds certificate A. |
| Refresh using A | Issues a new key pair for the same UUID. Keeps `serial=A`, records `pending=B`. | Checks the returned UUID against its saved nonempty ID and persists B. |
| First accepted Heartbeat using B | Promotes B to `serial` and clears `pending`. | Uses B for subsequent calls. |
| If the Refresh reply was lost | While B is pending, A can request another Refresh, but cannot send an ordinary Heartbeat. Once B is accepted, A is rejected. | Retries renewal with its last saved identity rather than creating a new UUID. |

These serials are illustrative. The manager stores actual certificate serial numbers as strings. Tool checks use the running worker's authenticated heartbeat.

## Expiry, confirmation and revocation

Three different clocks affect a worker:

| Clock | Meaning |
| --- | --- |
| Heartbeat freshness | At 12 seconds without a heartbeat the device appears offline. A reconnecting heartbeat with an established serial and no pending replacement requires Refresh. Offline does not mean revoked. |
| Inactivity deadline | `expires = last_contact + expiry_hours × 3600` in Unix seconds. **System** sets one limit for all workers (1–8760 hours, default 720). Startup and settings changes recalculate unexpired deadlines from last contact. Successful authenticated contact extends the deadline even when dispatch is paused. `svt-worker state` reports the last deadline received. |
| X.509 validity | The CA is issued for 3650 days and server/client certificates for 1095 days, with a five-minute start-time allowance. Activity updates the database deadline, not the signed certificate's validity. |

**To restore an inactive worker without changing its UUID:**

1. Start the worker. If its TLS certificate is still valid but the inactivity deadline passed, `Fleet.authenticate()` sets `requested=1` and returns `FAILED_PRECONDITION`.
2. Check `GET /web/devices` for the expected UUID and `confirmation_required=true`. In **Device**, select **Confirm**. `POST /web/devices/{device}/confirm` opens a 300-second approval window. HTTP 409 means there is no eligible pending request.
3. The running worker retries automatically. Only **Refresh** can use the approval to renew an inactive identity. Successful issuance clears the request and approval, preserves configuration and leaves the pause setting unchanged. Editing `expiry_hours` does not reactivate an already expired identity.

**To revoke a worker**, finish or cancel running jobs, then reassign or remove waiting translations pinned to its UUID. Either kind of outstanding work causes `DELETE /web/devices/{device}` to return HTTP 409. Deleting the device removes its authentication row; it does not rotate the CA or erase the worker's local files. A later authenticated call for that UUID returns `NOT_FOUND`.

## Recovery by failure

Startup never reconstructs authentication records from heartbeat times. A worker from an early v5 database with no matching authentication row or no recorded serial must pair again. This creates a new UUID. Reapply its path rules and models before resuming.

| Symptom | Action |
| --- | --- |
| Enroll returns `PERMISSION_DENIED` | Obtain a new invitation. The previous secret may be expired, cancelled, consumed or lost on manager restart. |
| Heartbeat returns `UNAUTHENTICATED` | Refresh the client certificate and reconnect. The normal worker loop does this automatically. |
| `FAILED_PRECONDITION` | Use the confirmation flow above. **Resume** changes dispatch only. |
| `NOT_FOUND` or a replaced certificate returns `PERMISSION_DENIED` | Pair again. Missing registration prompts for a new key in the foreground; a rejected certificate stops the worker. For background operation, run `svt-worker pair TOKEN -d`. The new UUID starts paused with default settings. |
| TLS fails before a Fleet response | Check the host, port, clocks and certificate validity. Confirmation cannot fix a failed TLS handshake. If the manager CA changed intentionally or the worker certificate is no longer valid, pair again with a trusted invitation after the server has a valid certificate chain. |

Back up the manager's CA file and SQLite database together. Restoring the database alone while generating a different CA leaves existing workers trusting the old root. Normal client renewal rotates a **worker key pair**, not the CA.
