"""TLS enrollment and mutually authenticated worker heartbeats."""

import asyncio
import base64
import json
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from time import monotonic, time
from uuid import uuid4

import grpc
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
from google.protobuf.wrappers_pb2 import StringValue
from pydantic import ValidationError

from .const import DATA_PATH
from .logs import log
from .models import DeviceSettings, Enrollment, Heartbeat
from .queue import OFFLINE, SETUP_PENDING

PEM = serialization.Encoding.PEM
SERVER = "svt-manager.internal"
PAIR_TIMEOUT = 13


def issue(name, issuer=None, purpose=None):
    key = ec.generate_private_key(ec.SECP256R1())
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    now = datetime.now(timezone.utc)
    builder = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer[0].subject if issuer else subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=1095 if issuer else 3650))
        .add_extension(x509.BasicConstraints(ca=not issuer, path_length=None), True)
    )
    if purpose:
        builder = builder.add_extension(x509.ExtendedKeyUsage([purpose]), False)
    if name == SERVER:
        builder = builder.add_extension(x509.SubjectAlternativeName([x509.DNSName(name)]), False)
    return builder.sign(issuer[1] if issuer else key, SHA256()), key


def key_bytes(key):
    return key.private_bytes(PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())


def authority():
    path = DATA_PATH / "authority.pem"
    if not path.exists():
        cert, key = issue("SVT v5 CA")
        with path.open("xb") as stream:
            path.chmod(0o600)
            stream.write(key_bytes(key) + cert.public_bytes(PEM))
        return cert, key
    data = path.read_bytes()
    boundary = data.index(b"-----BEGIN CERTIFICATE-----")
    return x509.load_pem_x509_certificate(data[boundary:]), serialization.load_pem_private_key(
        data[:boundary], None
    )


@dataclass
class Invitation:
    id: str
    secret: str
    deadline: float
    alias: str


class Fleet:
    def __init__(self, queue):
        self.queue = queue
        self.ca = issue("SVT debug CA") if queue.debug else authority()
        self.invitation: Invitation | None = None
        self.probes = {}
        self.stops: dict[str, asyncio.Future[bool]] = {}
        self.servers = []

    def invite(self, alias: str = ""):
        invite = Invitation(
            str(uuid4()), secrets.token_urlsafe(24), monotonic() + PAIR_TIMEOUT, alias
        )
        self.invitation = invite
        # Neither URL-safe base64 component can contain the worker's @ separator.
        root = base64.urlsafe_b64encode(self.ca[0].public_bytes(serialization.Encoding.DER))
        return {"id": invite.id, "code": f"{invite.secret}.{root.decode().rstrip('=')}"}

    def pending_invite(self):
        if self.invitation and self.invitation.deadline <= monotonic():
            self.invitation = None
        return self.invitation

    def refresh_invite(self, device: str):
        invite = self.pending_invite()
        if not invite or invite.id != device:
            return False
        invite.deadline = monotonic() + PAIR_TIMEOUT
        return True

    def cancel_invite(self, device: str):
        if self.invitation and self.invitation.id == device:
            self.invitation = None

    def credentials(self, device, contact, expires, serial=None):
        cert, key = issue(device, self.ca, ExtendedKeyUsageOID.CLIENT_AUTH)
        # Retain the previous serial for renewal only until the worker presents
        # the replacement. A lost response must not strand the saved identity.
        self.queue.db.execute(
            """INSERT INTO device_auth(device,serial,pending,contact,expires) VALUES (?,?,?,?,?)
               ON CONFLICT(device) DO UPDATE SET
                   serial=excluded.serial, pending=excluded.pending, contact=excluded.contact,
                   expires=excluded.expires, requested=0, approved_until=0""",
            (device, serial, str(cert.serial_number), contact, expires),
        )
        return StringValue(
            value=json.dumps(
                dict(
                    id=device,
                    cert=cert.public_bytes(PEM).decode(),
                    key=key_bytes(key).decode(),
                    last_contact=contact,
                    expires=expires,
                )
            )
        )

    async def enroll(self, request, context):
        try:
            enrollment = Enrollment.model_validate_json(request.value)
        except ValidationError:
            log.warning("Rejected malformed enrollment")
            await context.abort(grpc.StatusCode.INVALID_ARGUMENT, "Invalid enrollment")
        invite = self.pending_invite()
        if not invite or not secrets.compare_digest(
            invite.secret.encode(), enrollment.code.encode()
        ):
            log.warning("Rejected invalid or expired pairing code")
            await context.abort(grpc.StatusCode.PERMISSION_DENIED, "Invalid or expired code")
        self.invitation = None
        device = invite.id
        config = DeviceSettings(alias=invite.alias)
        contact = int(time())
        expires = contact + self.queue.system.expiry_seconds
        with self.queue.db:
            self.queue.db.execute(
                "INSERT INTO devices(id,config,inventory,paused) VALUES (?,?,?,?)",
                (
                    device,
                    config.model_dump_json(),
                    enrollment.inventory.model_dump_json(),
                    SETUP_PENDING,
                ),
            )
            credentials = self.credentials(device, contact, expires)
        self.queue.refresh()
        log.info("Enrolled worker %s", device)
        return credentials

    async def authenticate(self, context, *, refresh=False):
        auth = context.auth_context()
        device = auth["x509_common_name"][0].decode()
        cert = x509.load_pem_x509_certificate(auth["x509_pem_cert"][0])
        serial = str(cert.serial_number)
        db = self.queue.db
        row = db.execute(
            """SELECT device_auth.*,seen,paused FROM device_auth
               JOIN devices ON id=device WHERE device=?""",
            (device,),
        ).fetchone()
        if not row:
            await context.abort(grpc.StatusCode.NOT_FOUND, "Worker not registered. Pair again.")
        if serial not in (row["serial"], row["pending"]):
            log.warning("Rejected replaced certificate for worker %s", device)
            await context.abort(grpc.StatusCode.PERMISSION_DENIED, "Certificate replaced")
        contact = int(time())
        if row["expires"] <= contact and not (refresh and row["approved_until"] > contact):
            if not row["requested"]:
                log.warning("Worker %s requires confirmation after expiry", device)
                with db:
                    db.execute("UPDATE device_auth SET requested=1 WHERE device=?", (device,))
            await context.abort(grpc.StatusCode.FAILED_PRECONDITION, "Confirm on the Device page")
        reconnecting = time() - row["seen"] >= OFFLINE
        needs_refresh = serial != row["pending"] if row["pending"] else reconnecting
        if not refresh and needs_refresh:
            await context.abort(grpc.StatusCode.UNAUTHENTICATED, "Refresh certificate")
        expires = contact + self.queue.system.expiry_seconds
        with db:
            if refresh:
                log.debug("Renewing credentials for worker %s", device)
                # A stop belongs only to the current connection, never a later run.
                self.queue.stoppable.pop(device, None)
                if device in self.queue.draining:
                    self.queue.draining.remove(device)
                    if not self.queue.closing and row["paused"] == 2:
                        self.queue.suspend_jobs(device, True)
                stop = self.stops.get(device)
                if stop and not stop.done():
                    stop.set_result(False)
                return self.credentials(device, contact, expires, serial)
            db.execute(
                "UPDATE device_auth SET serial=?,pending=NULL,contact=?,expires=? WHERE device=?",
                (serial, contact, expires, device),
            )
        return device, dict(last_contact=contact, expires=expires)

    async def refresh(self, _request, context):
        return await self.authenticate(context, refresh=True)

    async def probe(self, device: str, kind: str, **params):
        key = (device, kind, str(uuid4()))
        result = asyncio.get_running_loop().create_future()
        self.probes[key] = (params, result)
        try:
            return await asyncio.wait_for(result, timeout=10)
        finally:
            del self.probes[key]

    async def stop_worker(self, device: str):
        result = asyncio.get_running_loop().create_future()
        self.stops[device] = result
        try:
            return await asyncio.wait_for(result, timeout=OFFLINE)
        finally:
            del self.stops[device]

    async def heartbeat(self, request, context):
        try:
            beat = Heartbeat.model_validate_json(request.value)
        except ValidationError as error:
            log.warning("Rejected malformed heartbeat")
            await context.abort(grpc.StatusCode.INVALID_ARGUMENT, str(error))
        device, timing = await self.authenticate(context)
        stop = self.stops.get(device)
        if stop and not stop.done() and not beat.offline and (beat.can_stop or beat.background):
            # Do not finalize or assign work while waiting for shutdown.
            response = dict(stop=True, cancel=[], recheck=False, suspend=False, job=None)
            return StringValue(value=json.dumps(response | timing))
        response = self.queue.heartbeat(device, beat)
        if stop and not stop.done():
            stop.set_result(beat.offline)
        for kind, report in (("ls", beat.ls), ("check", beat.check), ("mapping", beat.mapping)):
            if report:
                pending = self.probes.get((device, kind, report.id))
                if pending and not pending[1].done():
                    pending[1].set_result(report)
        if not beat.offline:
            for (owner, kind, request_id), (params, result) in self.probes.items():
                if owner == device and not result.done():
                    response[kind] = {"id": request_id, **params}
                    break
        return StringValue(value=json.dumps(response | timing))

    async def start(self):
        cert, key = issue(SERVER, self.ca, ExtendedKeyUsageOID.SERVER_AUTH)
        # nginx owns the public ports in containers and forwards TLS unchanged.
        if os.getenv("SVT_BEHIND_NGINX") == "1":
            enroll, control = "127.0.0.1:38890", "127.0.0.1:38891"
        else:
            enroll, control = "[::]:33300", "[::]:33301"
        for address, methods in [
            (enroll, {"Enroll": self.enroll}),
            (control, {"Refresh": self.refresh, "Heartbeat": self.heartbeat}),
        ]:
            server = grpc.aio.server()
            handlers = {
                name: grpc.unary_unary_rpc_method_handler(
                    handler,
                    request_deserializer=StringValue.FromString,
                    response_serializer=StringValue.SerializeToString,
                )
                for name, handler in methods.items()
            }
            server.add_generic_rpc_handlers(
                (grpc.method_handlers_generic_handler("svt.v5.Fleet", handlers),)
            )
            creds = grpc.ssl_server_credentials(
                [(key_bytes(key), cert.public_bytes(PEM))],
                root_certificates=self.ca[0].public_bytes(PEM),
                require_client_auth=address == control,
            )
            server.add_secure_port(address, creds)
            await server.start()
            self.servers.append(server)
            log.debug("Fleet listening on %s for %s", address, ", ".join(methods))

    async def stop(self):
        for server in self.servers:
            await server.stop(2)
