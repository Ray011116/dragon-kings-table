use super::*;
use tokio::sync::oneshot;

fn events() -> (Emit, mpsc::UnboundedReceiver<LanEvent>) {
    let (send, receive) = mpsc::unbounded_channel();
    (
        Box::new(move |event| {
            let _ = send.send(event);
        }),
        receive,
    )
}

async fn next(inbox: &mut mpsc::UnboundedReceiver<LanEvent>) -> LanEvent {
    time::timeout(Duration::from_secs(9), inbox.recv())
        .await
        .unwrap()
        .unwrap()
}

async fn check(inbox: &mut mpsc::UnboundedReceiver<LanEvent>, expected: Desk) -> String {
    loop {
        match next(inbox).await {
            LanEvent::Connected { check, desk } => {
                assert_eq!(desk, expected);
                return check;
            }
            LanEvent::Error { message } if message.starts_with("自动发布") => {}
            event => panic!("expected connection, got {event:?}"),
        }
    }
}

#[test]
fn text_contract() {
    assert_eq!(parse_code(" c0042 "), Ok(("C-0042".into(), Desk::Chess)));
    assert_eq!(parse_code("g-1234"), Ok(("G-1234".into(), Desk::Go)));
    for input in ["S-00000", "G-1x34", "G--1234", "M0123", "Ｇ-0001", "X-١٢٣٤"] {
        assert!(parse_code(input).is_err(), "{input}");
    }
    for input in [
        "8.8.8.8:53",
        "0.0.0.0:2",
        "192.168.1.1:0",
        "[::1]:1234",
        "localhost:1234",
    ] {
        assert!(parse_address(input).is_err(), "{input}");
    }
    assert!(parse_address("169.254.10.1:9999").is_ok());
    assert_eq!(
        serde_json::to_value(LanEvent::Connected {
            check: "89AB-CDEF".into(),
            desk: Desk::Xiangqi
        })
        .unwrap(),
        serde_json::json!({"type":"connected","check":"89AB-CDEF","desk":"xiangqi"})
    );
    assert!(wire::is_json(&format!(
        "\"{}\"",
        "棋".repeat((wire::MAX_JSON - 2) / 3)
    )));
    assert!(!wire::is_json(&format!(
        "\"{}\"",
        "棋".repeat(wire::MAX_JSON / 3)
    )));
}

#[tokio::test]
async fn two_instances_reconnect_then_reject_new_peer_and_close() {
    let host = Lan::default();
    let guest = Lan::default();
    let (host_emit, mut host_events) = events();
    let (guest_emit, mut guest_events) = events();
    let started = host
        .start(Role::Host, None, Some(Desk::Go), None, host_emit)
        .await
        .unwrap();
    let port = started
        .address
        .unwrap()
        .parse::<SocketAddrV4>()
        .unwrap()
        .port();
    let host_address = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);

    // Cut a real TCP stream without touching either app instance or its key.
    let proxy = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let proxy_address = proxy.local_addr().unwrap().to_string();
    let (cut, cut_signal) = oneshot::channel();
    let proxy_task = tokio::spawn(async move {
        let (mut client, _) = proxy.accept().await.unwrap();
        let mut server = TcpStream::connect(host_address).await.unwrap();
        tokio::select! {
            _ = cut_signal => {}
            _ = tokio::io::copy_bidirectional(&mut client, &mut server) => panic!("premature EOF"),
        }
        drop((client, server));
        let (mut client, _) = proxy.accept().await.unwrap();
        let mut server = TcpStream::connect(host_address).await.unwrap();
        let _ = tokio::io::copy_bidirectional(&mut client, &mut server).await;
    });
    guest
        .start(
            Role::Guest,
            Some(&started.code),
            None,
            Some(&proxy_address),
            guest_emit,
        )
        .await
        .unwrap();
    let first = check(&mut host_events, Desk::Go).await;
    assert_eq!(check(&mut guest_events, Desk::Go).await, first);
    assert!(host.send("invalid".into()).is_err());
    let data = format!("\"{}\"", "x".repeat(wire::MAX_JSON - 2));
    host.send(data.clone()).unwrap();
    assert!(
        matches!(next(&mut guest_events).await, LanEvent::Message { data: received } if received == data)
    );
    guest.send("[]".into()).unwrap();
    assert!(matches!(next(&mut host_events).await, LanEvent::Message { data } if data == "[]"));

    cut.send(()).unwrap();
    assert!(matches!(
        next(&mut host_events).await,
        LanEvent::Disconnected
    ));
    assert!(matches!(
        next(&mut guest_events).await,
        LanEvent::Disconnected
    ));
    assert_eq!(check(&mut host_events, Desk::Go).await, first);
    assert_eq!(check(&mut guest_events, Desk::Go).await, first);
    guest.stop().await;
    proxy_task.await.unwrap();
    assert!(matches!(
        next(&mut host_events).await,
        LanEvent::Disconnected
    ));

    let (replacement, mut replies) = events();
    guest
        .start(
            Role::Guest,
            Some(&started.code),
            None,
            Some(&host_address.to_string()),
            replacement,
        )
        .await
        .unwrap();
    assert!(matches!(next(&mut replies).await, LanEvent::Error { .. }));
    assert!(
        time::timeout(Duration::from_millis(150), host_events.recv())
            .await
            .is_err()
    );
    host.stop().await;
    guest.stop().await;
    assert!(TcpStream::connect(host_address).await.is_err());
    assert!(host.send("[]".into()).is_err());
    assert!(host
        .start(Role::Host, None, Some(Desk::Shogi), None, events().0)
        .await
        .is_ok());
    host.stop().await;
}

#[tokio::test]
async fn stalled_and_wrong_code_handshakes_free_the_listener() {
    let host = Lan::default();
    let guest = Lan::default();
    let (emit, mut host_events) = events();
    let started = host
        .start(Role::Host, None, Some(Desk::Chess), None, emit)
        .await
        .unwrap();
    let port = started
        .address
        .unwrap()
        .parse::<SocketAddrV4>()
        .unwrap()
        .port();
    let address = format!("127.0.0.1:{port}");
    let silent = TcpStream::connect(&address).await.unwrap();
    let mut silent = silent;
    use tokio::io::AsyncReadExt;
    let began = time::Instant::now();
    assert_eq!(
        time::timeout(Duration::from_secs(6), silent.read_u8())
            .await
            .unwrap()
            .unwrap_err()
            .kind(),
        std::io::ErrorKind::UnexpectedEof
    );
    assert!(began.elapsed() >= Duration::from_secs(3));

    let wrong = if started.code == "C-0000" {
        "C-0001"
    } else {
        "C-0000"
    };
    let (emit, mut wrong_events) = events();
    guest
        .start(Role::Guest, Some(wrong), None, Some(&address), emit)
        .await
        .unwrap();
    assert!(matches!(
        next(&mut wrong_events).await,
        LanEvent::Error { .. }
    ));
    guest.stop().await;
    let (emit, mut guest_events) = events();
    guest
        .start(Role::Guest, Some(&started.code), None, Some(&address), emit)
        .await
        .unwrap();
    assert_eq!(
        check(&mut host_events, Desk::Chess).await,
        check(&mut guest_events, Desk::Chess).await
    );
    guest.stop().await;
    let mut interrupted = TcpStream::connect(&address).await.unwrap();
    interrupted.set_nodelay(true).unwrap();
    use tokio::io::AsyncWriteExt;
    interrupted.write_all(&[0]).await.unwrap();
    time::timeout(Duration::from_secs(1), host.stop())
        .await
        .unwrap();
    assert!(TcpStream::connect(&address).await.is_err());
}

#[tokio::test]
async fn reconnect_rejects_a_replacement_host_at_the_same_address() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let address = listener.local_addr().unwrap().to_string();
    let guest = Lan::default();
    let (emit, mut inbox) = events();
    let code = "S-3401";
    guest
        .start(Role::Guest, Some(code), None, Some(&address), emit)
        .await
        .unwrap();

    let (stream, _) = listener.accept().await.unwrap();
    let key = wire::keys().unwrap();
    let first = wire::pair(stream, &key, code, false, None).await.unwrap();
    assert_eq!(check(&mut inbox, Desk::Shogi).await, first.check);
    drop(first);
    assert!(matches!(next(&mut inbox).await, LanEvent::Disconnected));

    let (stream, _) = time::timeout(Duration::from_secs(4), listener.accept())
        .await
        .unwrap()
        .unwrap();
    let replacement = wire::keys().unwrap();
    assert!(wire::pair(stream, &replacement, code, false, None)
        .await
        .is_err());
    assert!(
        matches!(next(&mut inbox).await, LanEvent::Error { message } if message.contains("身份已变更"))
    );
    guest.stop().await;
}

#[tokio::test]
#[ignore = "requires working IPv4 multicast and a private interface"]
async fn mdns_pairs_two_instances() {
    assert!(!discovery::local_addresses().is_empty());
    let host = Lan::default();
    let guest = Lan::default();
    let (emit, mut host_events) = events();
    let started = host
        .start(Role::Host, None, Some(Desk::Xiangqi), None, emit)
        .await
        .unwrap();
    let (emit, mut guest_events) = events();
    guest
        .start(Role::Guest, Some(&started.code), None, None, emit)
        .await
        .unwrap();
    assert_eq!(
        check(&mut host_events, Desk::Xiangqi).await,
        check(&mut guest_events, Desk::Xiangqi).await
    );
    guest.stop().await;
    host.stop().await;
}
