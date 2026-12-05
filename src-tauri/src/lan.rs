mod discovery;
#[cfg(test)]
mod tests;
mod wire;

use serde::{Deserialize, Serialize};
use std::net::{IpAddr, Ipv4Addr, SocketAddrV4};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::State;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;
use tokio::time;

const CONNECT_LIMIT: Duration = Duration::from_secs(1);
const RETRY_DELAY: Duration = Duration::from_secs(1);
const QUEUE_SIZE: usize = 16;

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Desk {
    Shogi,
    Go,
    Chess,
    Xiangqi,
}

impl Desk {
    fn prefix(self) -> char {
        match self {
            Self::Shogi => 'S',
            Self::Go => 'G',
            Self::Chess => 'C',
            Self::Xiangqi => 'X',
        }
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Role {
    Host,
    Guest,
}

#[derive(Serialize)]
pub(crate) struct Started {
    code: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    address: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub(crate) enum LanEvent {
    Connected { check: String, desk: Desk },
    Disconnected,
    Message { data: String },
    Error { message: &'static str },
}

type SenderSlot = Arc<Mutex<Option<mpsc::Sender<String>>>>;
type Emit = Box<dyn Fn(LanEvent) + Send + Sync>;

struct Room {
    task: JoinHandle<()>,
    outbound: SenderSlot,
}

#[derive(Default)]
pub(crate) struct Lan {
    operations: tokio::sync::Mutex<()>,
    room: Mutex<Option<Room>>,
}

impl Drop for Lan {
    fn drop(&mut self) {
        if let Ok(Some(room)) = self.room.get_mut() {
            room.task.abort();
        }
    }
}

enum Endpoint {
    Host {
        listener: TcpListener,
        addresses: Vec<Ipv4Addr>,
    },
    Guest {
        manual: Option<SocketAddrV4>,
    },
}

struct Session {
    code: String,
    desk: Desk,
    key: snow::Keypair,
    emit: Emit,
    outbound: SenderSlot,
}

fn parse_code(input: &str) -> Result<(String, Desk), &'static str> {
    let text = input.trim().to_ascii_uppercase();
    let (prefix, digits) = match text.as_bytes() {
        [prefix, b'-', digits @ ..] | [prefix, digits @ ..] => (*prefix, digits),
        _ => return Err("请输入有效房码。"),
    };
    let desk = match prefix {
        b'S' => Desk::Shogi,
        b'G' => Desk::Go,
        b'C' => Desk::Chess,
        b'X' => Desk::Xiangqi,
        _ => return Err("请输入有效房码。"),
    };
    if digits.len() != 4 || !digits.iter().all(u8::is_ascii_digit) {
        return Err("请输入有效房码。");
    }
    Ok((
        format!(
            "{}-{}",
            desk.prefix(),
            std::str::from_utf8(digits).expect("ASCII digits")
        ),
        desk,
    ))
}

fn parse_address(input: &str) -> Result<SocketAddrV4, &'static str> {
    let address: SocketAddrV4 = input
        .trim()
        .parse()
        .map_err(|_| "请输入局域网 IPv4:端口。")?;
    if address.port() == 0 || !discovery::local(*address.ip()) {
        return Err("请输入局域网 IPv4:端口。");
    }
    Ok(address)
}

impl Lan {
    async fn start(
        &self,
        role: Role,
        code: Option<&str>,
        desk: Option<Desk>,
        address: Option<&str>,
        emit: Emit,
    ) -> Result<Started, &'static str> {
        let _operation = self.operations.lock().await;
        if self
            .room
            .lock()
            .map_err(|_| "无法打开局域网。")?
            .as_ref()
            .is_some_and(|room| !room.task.is_finished())
        {
            return Err("请先退出当前局域网房间。");
        }
        let (code, desk, address, endpoint) = match role {
            Role::Host => {
                let desk = desk.ok_or("请选择棋桌。")?;
                let code = format!("{}-{:04}", desk.prefix(), rand::random_range(0..10_000));
                let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, 0))
                    .await
                    .map_err(|_| "无法开启局域网房间。")?;
                let port = listener
                    .local_addr()
                    .map_err(|_| "无法取得房间端口。")?
                    .port();
                let addresses = discovery::local_addresses();
                let address = SocketAddrV4::new(
                    addresses.first().copied().unwrap_or(Ipv4Addr::LOCALHOST),
                    port,
                );
                (
                    code,
                    desk,
                    Some(address),
                    Endpoint::Host {
                        listener,
                        addresses,
                    },
                )
            }
            Role::Guest => {
                let (code, from_code) = parse_code(code.unwrap_or_default())?;
                if desk.is_some_and(|desk| desk != from_code) {
                    return Err("房码与当前棋桌不符。");
                }
                let manual = address
                    .map(str::trim)
                    .filter(|text| !text.is_empty())
                    .map(parse_address)
                    .transpose()?;
                (code, from_code, manual, Endpoint::Guest { manual })
            }
        };
        let key = wire::keys().map_err(|_| "无法初始化局域网加密。")?;
        let outbound = Arc::new(Mutex::new(None));
        let mut active = self.room.lock().map_err(|_| "无法打开局域网。")?;
        let session = Session {
            code: code.clone(),
            desk,
            key,
            emit,
            outbound: outbound.clone(),
        };
        let task = tokio::spawn(async move {
            match endpoint {
                Endpoint::Host {
                    listener,
                    addresses,
                } => session.host(listener, addresses).await,
                Endpoint::Guest { manual } => session.guest(manual).await,
            }
        });
        *active = Some(Room { task, outbound });
        Ok(Started {
            code,
            address: address.map(|address| address.to_string()),
        })
    }

    fn send(&self, data: String) -> Result<(), &'static str> {
        if !wire::is_json(&data) {
            return Err("消息须为不超过 60 KiB 的 JSON。");
        }
        let active = self.room.lock().map_err(|_| "局域网连接不可用。")?;
        let room = active.as_ref().ok_or("局域网尚未连接。")?;
        let outbound = room.outbound.lock().map_err(|_| "局域网连接不可用。")?;
        let send = outbound.as_ref().ok_or("局域网尚未连接。")?;
        send.try_send(data).map_err(|error| match error {
            mpsc::error::TrySendError::Full(_) => "发送队列已满，请稍后重试。",
            mpsc::error::TrySendError::Closed(_) => "局域网连接已断开。",
        })
    }

    async fn stop(&self) {
        let _operation = self.operations.lock().await;
        let room = self.room.lock().ok().and_then(|mut active| active.take());
        if let Some(room) = room {
            room.task.abort();
            let _ = room.task.await;
        }
    }
}

impl Session {
    async fn host(&self, listener: TcpListener, addresses: Vec<Ipv4Addr>) {
        let port = listener.local_addr().expect("bound listener").port();
        let instance = format!("dkt-{:016x}", rand::random::<u64>());
        let _publication = if addresses.is_empty() {
            None
        } else {
            match discovery::Discovery::publish(&self.code, &instance, port, &addresses) {
                Ok(publication) => Some(publication),
                Err(_) => {
                    (self.emit)(LanEvent::Error {
                        message: "自动发布失败，请让好友填写 IPv4:端口。",
                    });
                    None
                }
            }
        };
        let mut identity = None;
        loop {
            let Ok((stream, address)) = listener.accept().await else {
                (self.emit)(LanEvent::Error {
                    message: "房间监听已关闭，请重建房间。",
                });
                return;
            };
            if !matches!(address.ip(), IpAddr::V4(ip) if discovery::local(ip)) {
                continue;
            }
            let pinned = identity.as_ref().map(|(key, _): &([u8; 32], String)| key);
            if let Ok(link) = wire::pair(stream, &self.key, &self.code, false, pinned).await {
                let (_, check) = identity.get_or_insert_with(|| (link.peer, link.check.clone()));
                self.connected(link, check).await;
            }
        }
    }

    async fn guest(&self, manual: Option<SocketAddrV4>) {
        let addresses = if let Some(address) = manual {
            vec![address]
        } else {
            match discovery::find(&self.code).await {
                Ok(addresses) => addresses,
                Err(message) => {
                    (self.emit)(LanEvent::Error { message });
                    return;
                }
            }
        };
        for address in addresses {
            if let Ok(link) = self.dial(address, None).await {
                let peer = link.peer;
                let check = link.check.clone();
                self.connected(link, &check).await;
                self.reconnect(address, &peer, &check).await;
                return;
            }
        }
        (self.emit)(LanEvent::Error {
            message: "无法加入房间，请检查房码、地址和网络。",
        });
    }

    async fn dial(
        &self,
        address: SocketAddrV4,
        peer: Option<&[u8; 32]>,
    ) -> Result<wire::Link, wire::PairError> {
        let stream = time::timeout(CONNECT_LIMIT, TcpStream::connect(address))
            .await
            .map_err(|_| wire::PairError::Failed)??;
        wire::pair(stream, &self.key, &self.code, true, peer).await
    }

    async fn reconnect(&self, address: SocketAddrV4, peer: &[u8; 32], check: &str) {
        loop {
            time::sleep(RETRY_DELAY).await;
            match self.dial(address, Some(peer)).await {
                Ok(link) => self.connected(link, check).await,
                Err(wire::PairError::DifferentPeer) => {
                    (self.emit)(LanEvent::Error {
                        message: "房间身份已变更，请重新配对。",
                    });
                    return;
                }
                Err(wire::PairError::Failed) => {}
            }
        }
    }

    async fn connected(&self, link: wire::Link, check: &str) {
        let (send, queue) = mpsc::channel(QUEUE_SIZE);
        if let Ok(mut outbound) = self.outbound.lock() {
            *outbound = Some(send);
        }
        (self.emit)(LanEvent::Connected {
            check: check.to_owned(),
            desk: self.desk,
        });
        link.run(queue, |data| (self.emit)(LanEvent::Message { data }))
            .await;
        if let Ok(mut outbound) = self.outbound.lock() {
            *outbound = None;
        }
        (self.emit)(LanEvent::Disconnected);
    }
}

#[tauri::command]
pub(crate) async fn lan_start(
    lan: State<'_, Lan>,
    role: Role,
    code: Option<String>,
    desk: Option<Desk>,
    address: Option<String>,
    channel: Channel<LanEvent>,
) -> Result<Started, &'static str> {
    lan.start(
        role,
        code.as_deref(),
        desk,
        address.as_deref(),
        Box::new(move |event| {
            let _ = channel.send(event);
        }),
    )
    .await
}

#[tauri::command]
pub(crate) fn lan_send(lan: State<'_, Lan>, data: String) -> Result<(), &'static str> {
    lan.send(data)
}

#[tauri::command]
pub(crate) async fn lan_stop(lan: State<'_, Lan>) -> Result<(), &'static str> {
    lan.stop().await;
    Ok(())
}
