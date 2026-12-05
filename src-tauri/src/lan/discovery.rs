use mdns_sd::{ServiceDaemon, ServiceEvent, ServiceInfo};
use std::net::{IpAddr, Ipv4Addr, SocketAddrV4};
use std::time::Duration;
use tokio::time::{self, Instant};

const SERVICE: &str = "_dkt-lan._tcp.local.";
const SEARCH_LIMIT: Duration = Duration::from_secs(7);
const COLLISION_WINDOW: Duration = Duration::from_millis(900);

pub(super) fn local(ip: Ipv4Addr) -> bool {
    ip.is_private() || ip.is_link_local() || ip.is_loopback()
}

pub(super) fn local_addresses() -> Vec<Ipv4Addr> {
    let mut addresses: Vec<_> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(ip) if local(ip) && !ip.is_loopback() => Some(ip),
            _ => None,
        })
        .collect();
    addresses.sort_by_key(|ip| (ip.is_link_local(), *ip));
    addresses.dedup();
    addresses
}

pub(super) struct Discovery {
    daemon: ServiceDaemon,
    published: Option<String>,
}

impl Discovery {
    fn new() -> Result<Self, mdns_sd::Error> {
        let daemon = ServiceDaemon::new()?;
        Ok(Self {
            daemon,
            published: None,
        })
    }

    pub(super) fn publish(
        code: &str,
        instance: &str,
        port: u16,
        ips: &[Ipv4Addr],
    ) -> Result<Self, mdns_sd::Error> {
        let mut discovery = Self::new()?;
        let ips: Vec<_> = ips.iter().copied().map(IpAddr::V4).collect();
        let info = ServiceInfo::new(
            SERVICE,
            instance,
            &format!("{instance}.local."),
            ips.as_slice(),
            port,
            &[("code", code)][..],
        )?;
        let fullname = info.get_fullname().to_owned();
        discovery.daemon.register(info)?;
        discovery.published = Some(fullname);
        Ok(discovery)
    }
}

impl Drop for Discovery {
    fn drop(&mut self) {
        if let Some(name) = &self.published {
            let _ = self.daemon.unregister(name);
        }
        let _ = self.daemon.shutdown();
    }
}

#[derive(Debug, PartialEq, Eq)]
enum CandidateError {
    Collision,
}

#[derive(Default)]
struct Candidates {
    room: Option<String>,
    addresses: Vec<SocketAddrV4>,
}

impl Candidates {
    fn record(
        &mut self,
        room: &str,
        addresses: impl Iterator<Item = SocketAddrV4>,
    ) -> Result<(), CandidateError> {
        for address in addresses.take(8) {
            if self
                .room
                .as_deref()
                .is_some_and(|previous| previous != room)
            {
                return Err(CandidateError::Collision);
            }
            if self.room.is_none() {
                self.room = Some(room.to_owned());
            }
            if self.addresses.len() < 8 && !self.addresses.contains(&address) {
                self.addresses.push(address);
            }
        }
        Ok(())
    }
}

pub(super) async fn find(code: &str) -> Result<Vec<SocketAddrV4>, &'static str> {
    let discovery = Discovery::new().map_err(|_| "无法搜索局域网，请填写 IPv4:端口。")?;
    let events = discovery
        .daemon
        .browse(SERVICE)
        .map_err(|_| "无法搜索局域网，请填写 IPv4:端口。")?;
    let mut found = Candidates::default();
    let mut deadline = Instant::now() + SEARCH_LIMIT;
    while let Ok(Ok(event)) = time::timeout_at(deadline, events.recv_async()).await {
        let ServiceEvent::ServiceResolved(info) = event else {
            continue;
        };
        if info.get_property_val_str("code") != Some(code) || info.get_port() == 0 {
            continue;
        }
        let first = found.addresses.is_empty();
        let addresses = info
            .get_addresses_v4()
            .into_iter()
            .filter(|ip| local(*ip) && !ip.is_loopback())
            .map(|ip| SocketAddrV4::new(ip, info.get_port()));
        found
            .record(info.get_fullname(), addresses)
            .map_err(|_| "局域网有重复房码，请重建房间或填写 IPv4:端口。")?;
        if first && !found.addresses.is_empty() {
            deadline = deadline.min(Instant::now() + COLLISION_WINDOW);
        }
    }
    if found.addresses.is_empty() {
        Err("找不到房间，请检查房码或填写 IPv4:端口。")
    } else {
        found
            .addresses
            .sort_by_key(|address| (address.ip().is_link_local(), *address));
        Ok(found.addresses)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn advertisements_distinguish_interfaces_from_room_code_collisions() {
        let mut found = Candidates::default();
        let a = "192.168.2.1:3000".parse().unwrap();
        let b = "192.168.3.1:3000".parse().unwrap();
        found.record("first", [a, b, a].into_iter()).unwrap();
        found.record("first", [a].into_iter()).unwrap();
        assert_eq!(found.addresses, [a, b]);
        assert_eq!(
            found.record("other", [a].into_iter()),
            Err(CandidateError::Collision)
        );
    }
}
