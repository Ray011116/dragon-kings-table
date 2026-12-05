use std::io;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::mpsc;
use tokio::time::{self, Instant};

pub(super) const MAX_JSON: usize = 60 * 1024;
const MAX_FRAME: usize = MAX_JSON + 1 + 16;
const NOISE: &str = "Noise_XX_25519_ChaChaPoly_BLAKE2s";
const READY: u8 = 0;
const PING: u8 = 1;
const DATA: u8 = 2;
const HANDSHAKE_LIMIT: Duration = Duration::from_secs(4);
const PING_INTERVAL: Duration = Duration::from_secs(3);
const SILENCE_LIMIT: Duration = Duration::from_secs(12);
const WRITE_LIMIT: Duration = Duration::from_secs(3);

pub(super) fn keys() -> Result<snow::Keypair, snow::Error> {
    snow::Builder::new(NOISE.parse()?).generate_keypair()
}

pub(super) fn is_json(data: &str) -> bool {
    data.len() <= MAX_JSON && serde_json::from_str::<serde::de::IgnoredAny>(data).is_ok()
}

#[derive(Debug)]
pub(super) enum PairError {
    Failed,
    DifferentPeer,
}

impl From<io::Error> for PairError {
    fn from(_: io::Error) -> Self {
        Self::Failed
    }
}

impl From<snow::Error> for PairError {
    fn from(_: snow::Error) -> Self {
        Self::Failed
    }
}

pub(super) struct Link {
    stream: TcpStream,
    noise: snow::TransportState,
    pub(super) peer: [u8; 32],
    pub(super) check: String,
}

pub(super) async fn pair(
    stream: TcpStream,
    key: &snow::Keypair,
    code: &str,
    initiator: bool,
    expected_peer: Option<&[u8; 32]>,
) -> Result<Link, PairError> {
    time::timeout(
        HANDSHAKE_LIMIT,
        handshake(stream, key, code, initiator, expected_peer),
    )
    .await
    .map_err(|_| PairError::Failed)?
}

async fn handshake(
    mut stream: TcpStream,
    key: &snow::Keypair,
    code: &str,
    initiator: bool,
    expected_peer: Option<&[u8; 32]>,
) -> Result<Link, PairError> {
    stream.set_nodelay(true)?;
    let prologue = format!("dragon-kings-table/lan/1/{code}");
    let builder = snow::Builder::new(NOISE.parse()?)
        .prologue(prologue.as_bytes())?
        .local_private_key(&key.private)?;
    let mut noise = if initiator {
        builder.build_initiator()?
    } else {
        builder.build_responder()?
    };
    let mut output = [0; 128];
    let mut input = [0; 128];
    let mut clear = [0; 128];
    for send in [initiator, !initiator, initiator] {
        if send {
            let n = noise.write_message(&[], &mut output)?;
            write_frame(&mut stream, &output[..n]).await?;
        } else {
            let frame = read_frame(&mut stream, &mut input).await?;
            if noise.read_message(frame, &mut clear)? != 0 {
                return Err(PairError::Failed);
            }
        }
    }
    let peer = noise
        .get_remote_static()
        .and_then(|key| key.try_into().ok())
        .ok_or(PairError::Failed)?;
    if expected_peer.is_some_and(|wanted| wanted != &peer) {
        return Err(PairError::DifferentPeer);
    }
    let digest = noise.get_handshake_hash();
    let check = format!(
        "{:02X}{:02X}-{:02X}{:02X}",
        digest[0], digest[1], digest[2], digest[3]
    );
    let mut noise = noise.into_transport_mode()?;

    // The host only acknowledges after accepting the guest identity. The guest must
    // also prove it reached transport mode and accepted the pinned host.
    if initiator {
        let n = noise.write_message(&[READY], &mut output)?;
        write_frame(&mut stream, &output[..n]).await?;
    }
    let frame = read_frame(&mut stream, &mut input).await?;
    if noise.read_message(frame, &mut clear)? != 1 || clear[0] != READY {
        return Err(PairError::Failed);
    }
    if !initiator {
        let n = noise.write_message(&[READY], &mut output)?;
        write_frame(&mut stream, &output[..n]).await?;
    }
    Ok(Link {
        stream,
        noise,
        peer,
        check,
    })
}

async fn read_frame<'a>(stream: &mut TcpStream, buffer: &'a mut [u8]) -> io::Result<&'a [u8]> {
    let n = stream.read_u16().await? as usize;
    if n == 0 || n > buffer.len() {
        return Err(invalid_frame());
    }
    stream.read_exact(&mut buffer[..n]).await?;
    Ok(&buffer[..n])
}

async fn write_frame(stream: &mut TcpStream, frame: &[u8]) -> io::Result<()> {
    stream.write_u16(frame.len() as u16).await?;
    stream.write_all(frame).await
}

fn invalid_frame() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid LAN frame")
}

impl Link {
    pub(super) async fn run(
        mut self,
        mut send: mpsc::Receiver<String>,
        on_message: impl Fn(String),
    ) {
        // A single owner advances both Noise nonces. Cancellation in select! only
        // interrupts read(), so already-read pieces of a TCP frame are retained.
        let mut incoming = Vec::new();
        let mut chunk = [0; 4096];
        let mut clear = vec![0; MAX_JSON + 1];
        let mut output = vec![0; MAX_FRAME];
        let mut ping = time::interval_at(Instant::now() + PING_INTERVAL, PING_INTERVAL);
        ping.set_missed_tick_behavior(time::MissedTickBehavior::Delay);
        let mut deadline = Instant::now() + SILENCE_LIMIT;
        loop {
            let packet = tokio::select! {
                value = self.stream.read(&mut chunk) => {
                    let Ok(bytes) = value else { break };
                    if bytes == 0 { break; }
                    incoming.extend_from_slice(&chunk[..bytes]);
                    let mut offset = 0;
                    while incoming.len() - offset >= 2 {
                        let n = u16::from_be_bytes([incoming[offset], incoming[offset+1]]) as usize;
                        if !(17..=MAX_FRAME).contains(&n) { return; }
                        let end = offset + n + 2;
                        if incoming.len() < end { break; }
                        let Ok(size) = self.noise.read_message(&incoming[offset+2..end], &mut clear) else { return };
                        match clear.get(..size) {
                            Some([PING]) => {}
                            Some([DATA, bytes @ ..]) => {
                                let Ok(data) = std::str::from_utf8(bytes) else { return };
                                if !is_json(data) { return; }
                                on_message(data.to_owned());
                            }
                            _ => return,
                        }
                        deadline = Instant::now() + SILENCE_LIMIT;
                        offset = end;
                    }
                    incoming.drain(..offset);
                    continue;
                }
                value = send.recv() => {
                    let Some(data) = value else { break };
                    clear[0] = DATA;
                    clear[1..=data.len()].copy_from_slice(data.as_bytes());
                    &clear[..1 + data.len()]
                }
                _ = ping.tick() => &[PING],
                _ = time::sleep_until(deadline) => break,
            };
            let Ok(n) = self.noise.write_message(packet, &mut output) else {
                break;
            };
            if !matches!(
                time::timeout(WRITE_LIMIT, write_frame(&mut self.stream, &output[..n])).await,
                Ok(Ok(()))
            ) {
                break;
            }
        }
    }
}
