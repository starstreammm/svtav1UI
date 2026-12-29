use crate::device;
use anyhow::{bail, ensure, Context, Result};
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
    Engine,
};
use http::uri::PathAndQuery;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs::{self, File, TryLockError},
    io::{self, IsTerminal, Write},
    net::IpAddr,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tonic::{
    client::Grpc,
    codec::ProstCodec,
    transport::{Certificate, Channel, ClientTlsConfig, Endpoint, Identity},
    Request, Status,
};

pub struct Client(Grpc<Channel>);

impl Client {
    // Prost encodes String as field 1, the entire Envelope in fleet.proto.
    async fn call(&mut self, path: &'static str, json: String) -> Result<String> {
        self.0
            .ready()
            .await
            .map_err(|error| Status::unavailable(error.to_string()))?;
        let response = self
            .0
            .unary(
                Request::new(json),
                PathAndQuery::from_static(path),
                ProstCodec::<String, String>::default(),
            )
            .await?;
        Ok(response.into_inner())
    }

    pub async fn heartbeat(&mut self, request: &serde_json::Value) -> Result<String> {
        self.call("/svt.v5.Fleet/Heartbeat", request.to_string())
            .await
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Ports {
    tls: u16,
    mtls: u16,
}

impl Default for Ports {
    fn default() -> Self {
        Self {
            tls: 33300,
            mtls: 33301,
        }
    }
}

impl std::str::FromStr for Ports {
    type Err = anyhow::Error;

    fn from_str(value: &str) -> Result<Self> {
        let (tls, mtls) = value.split_once(',').context("Expected --port TLS,MTLS")?;
        let tls = tls.parse::<u16>().context("Invalid TLS port")?;
        let mtls = mtls.parse::<u16>().context("Invalid mTLS port")?;
        ensure!(tls != 0 && mtls != 0, "Ports must be in the range 1–65535");
        Ok(Self { tls, mtls })
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub struct Timing {
    pub last_contact: u64,
    pub expires: u64,
}

#[derive(Deserialize, Serialize)]
struct Issued {
    #[serde(default)]
    id: String,
    cert: String,
    key: String,
    #[serde(default)]
    last_contact: u64,
    #[serde(default)]
    expires: u64,
}

#[derive(Deserialize, Serialize)]
pub struct Credentials {
    pub host: String,
    #[serde(default)]
    pub ports: Ports,
    ca: String,
    #[serde(default)]
    ip: Option<IpAddr>,
    #[serde(flatten)]
    issued: Issued,
}

#[derive(Deserialize, Serialize)]
struct State {
    id: String,
    status: String,
    timing: Timing,
}

pub fn path(extension: &str) -> Result<PathBuf> {
    let name = format!("svt-worker.{extension}");
    if let Some(dir) = std::env::var_os("SVT_WORKER_DATA") {
        return Ok(PathBuf::from(dir).join(name));
    }
    Ok(std::env::current_exe()?.with_file_name(name))
}

fn legacy_identity() -> Option<PathBuf> {
    dirs::config_dir().map(|dir| dir.join("svt-worker/identity.json"))
}

pub fn lock() -> Result<Option<File>> {
    let file = File::options()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(path("lock")?)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(e)) => Err(e.into()),
    }
}

pub fn reset() -> Result<()> {
    let _guard = lock()?.context("Stop the running worker before resetting it")?;
    let mut files = Vec::new();
    // Remove the fallback first so a partial reset cannot revive an older pairing.
    for file in legacy_identity()
        .into_iter()
        .chain([path("state")?, path("log")?, path("json")?])
    {
        if file
            .try_exists()
            .with_context(|| format!("Cannot inspect {}", file.display()))?
        {
            files.push(file);
        }
    }
    if files.is_empty() {
        println!("No saved worker data to reset.");
        return Ok(());
    }

    eprintln!("Reset will permanently delete these worker files:");
    for file in &files {
        eprintln!("    {}", file.display());
    }
    eprintln!("You will need to pair again. Type 'yes' to continue:");
    let mut answer = String::new();
    io::stdin().read_line(&mut answer)?;
    if answer.trim() != "yes" {
        println!("Reset cancelled.");
        return Ok(());
    }

    for file in files {
        fs::remove_file(&file).with_context(|| format!("Cannot delete {}", file.display()))?;
    }
    println!("Worker reset. Run svt-worker pair TOKEN to pair again.");
    Ok(())
}

fn save(file: &Path, data: &impl Serialize, durable: bool) -> Result<()> {
    let mut temp = tempfile::Builder::new()
        .prefix(".svt-worker-")
        .tempfile_in(file.parent().context("Missing directory")?)?;
    serde_json::to_writer(&mut temp, data)?;
    temp.flush()?;
    if durable {
        temp.as_file().sync_all()?;
    }
    temp.persist(file)?;
    Ok(())
}

async fn connect(
    host: &str,
    port: u16,
    ca: &str,
    identity: Option<Identity>,
) -> Result<(Client, IpAddr)> {
    let mut tls = ClientTlsConfig::new()
        .domain_name("svt-manager.internal")
        .ca_certificate(Certificate::from_pem(ca));
    if let Some(id) = identity {
        tls = tls.identity(id);
    }
    let mut last_error = None;
    let addresses = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| tonic::Status::unavailable(format!("Cannot resolve {host}: {error}")))?;
    for addr in addresses {
        let endpoint = Endpoint::from_shared(format!("https://{addr}"))?
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(5))
            .tls_config(tls.clone())?;
        match endpoint.connect().await {
            Ok(channel) => return Ok((Client(Grpc::new(channel)), addr.ip())),
            Err(error) => last_error = Some(error),
        }
    }
    match last_error {
        Some(error) => Err(error.into()),
        None => Err(tonic::Status::unavailable("No address for manager").into()),
    }
}

impl Credentials {
    pub fn load() -> Result<Option<Self>> {
        let mut file = path("json")?;
        if !file.try_exists()? {
            // Import an existing v5 identity on its first successful renewal.
            let Some(legacy) = legacy_identity() else {
                return Ok(None);
            };
            file = legacy;
            if !file.try_exists()? {
                return Ok(None);
            }
        }
        Ok(Some(
            serde_json::from_slice(&fs::read(&file)?)
                .with_context(|| format!("Invalid worker config: {}", file.display()))?,
        ))
    }

    pub async fn pair(token: &str, ports: Ports) -> Result<Self> {
        let mut input = String::new();
        let token = if token == "-" {
            if io::stdin().is_terminal() {
                eprintln!("Paste the one-time token from Device → Add device:");
            }
            if io::stdin().read_line(&mut input)? == 0 {
                bail!("Pairing required. Run svt-worker pair TOKEN.");
            }
            input.trim()
        } else {
            token
        };
        let (code, host) = token.split_once('@').context("Expected TOKEN@ADDRESS")?;
        ensure!(
            !host.is_empty()
                && (host.parse::<IpAddr>().is_ok()
                    || host
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')),
            "Expected a manager hostname or IP address after @"
        );
        let (secret, root) = code.split_once('.').context("Invalid pairing token")?;
        ensure!(
            !secret.is_empty() && !root.is_empty(),
            "Incomplete pairing token"
        );
        let der = URL_SAFE_NO_PAD
            .decode(root)
            .context("Invalid pairing certificate")?;
        let ca = format!(
            "-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----\n",
            STANDARD.encode(der)
        );
        let inventory = device::inventory(&device::system()).await?;
        let (mut client, ip) = connect(host, ports.tls, &ca, None).await?;
        let request = json!({"code": secret, "inventory": inventory});
        let response = client
            .call("/svt.v5.Fleet/Enroll", request.to_string())
            .await?;
        let auth = Self {
            host: host.to_owned(),
            ports,
            ca,
            ip: Some(ip),
            issued: serde_json::from_str(&response)?,
        };
        auth.persist()?;
        eprintln!(
            "Paired worker {}. Save its initial settings on the Device page to start accepting tasks.",
            auth.issued.id
        );
        Ok(auth)
    }

    pub async fn client(&mut self) -> Result<Client> {
        let identity = Identity::from_pem(&self.issued.cert, &self.issued.key);
        let (client, ip) = connect(&self.host, self.ports.mtls, &self.ca, Some(identity)).await?;
        self.ip = Some(ip);
        Ok(client)
    }

    pub async fn renew(&mut self) -> Result<()> {
        let response = self
            .client()
            .await?
            .call("/svt.v5.Fleet/Refresh", String::new())
            .await?;
        let issued: Issued = serde_json::from_str(&response)?;
        ensure!(
            self.issued.id.is_empty() || self.issued.id == issued.id,
            "Worker ID changed"
        );
        self.issued = issued;
        self.persist()
    }

    fn persist(&self) -> Result<()> {
        save(&path("json")?, self, true)?;
        self.record("Disconnected", self.timing())
    }

    pub fn timing(&self) -> Timing {
        Timing {
            last_contact: self.issued.last_contact,
            expires: self.issued.expires,
        }
    }

    pub fn record(&self, status: &str, timing: Timing) -> Result<()> {
        let state = State {
            id: self.issued.id.clone(),
            status: status.into(),
            timing,
        };
        save(&path("state")?, &state, false)
    }

    fn state(&self) -> Result<State> {
        let file = path("state")?;
        let mut state = State {
            id: self.issued.id.clone(),
            status: "Disconnected".into(),
            timing: self.timing(),
        };
        if file.try_exists()? {
            let saved: State = serde_json::from_slice(&fs::read(file)?)?;
            if saved.id == state.id && saved.timing.last_contact >= state.timing.last_contact {
                state = saved;
            }
        }
        Ok(state)
    }

    pub fn last_timing(&self) -> Result<Timing> {
        Ok(self.state()?.timing)
    }

    pub fn show(&self) -> Result<()> {
        let state = self.state()?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let status = match state.status.as_str() {
            "Connected"
                if now.saturating_sub(state.timing.last_contact) >= 12 || lock()?.is_some() =>
            {
                "Disconnected"
            }
            other => other,
        };
        let formatted = |timestamp| {
            if timestamp == 0 {
                "Unknown".to_owned()
            } else {
                httpdate::fmt_http_date(UNIX_EPOCH + Duration::from_secs(timestamp))
            }
        };
        println!("State: {status}");
        println!("Host: {}", self.host);
        println!(
            "Host IP: {}",
            self.ip
                .map(|ip| ip.to_string())
                .unwrap_or_else(|| "Unknown".into())
        );
        println!("TLS port: {}", self.ports.tls);
        println!("mTLS port: {}", self.ports.mtls);
        println!("Worker ID: {}", self.issued.id);
        println!("Certificate expires: {}", formatted(state.timing.expires));
        println!("Last contact: {}", formatted(state.timing.last_contact));
        Ok(())
    }
}
