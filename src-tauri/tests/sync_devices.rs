//! Device flows (`sync::devices`) on one `FakeServer`: first setup, pairing
//! with the verification code, recovery, removal with key rotation, and how
//! the engine behaves for devices that were offline across a rotation.

mod sync_support;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, RwLock};

use async_trait::async_trait;
use nexum_lib::projects;
use nexum_lib::storage::Db;
use nexum_lib::sync::auth::AppAuth;
use nexum_lib::sync::commands::{
    SyncParts, bind_signed_in, delete_account, forget_account_locally, status_of,
};
use nexum_lib::sync::crypto::{
    DevicePublic, KemKeyPair, PairingNonce, SignKeyPair, SignPublic, Signature, commitment,
};
use nexum_lib::sync::devices::{Devices, JoinStep, bind_account};
use nexum_lib::sync::engine::{Engine, KeyHandle, RecordingSink};
use nexum_lib::sync::fake_server::{FakeServer, FakeUser};
use nexum_lib::sync::keys::{Handout, TrustList};
use nexum_lib::sync::records::RemoteRecord;
use nexum_lib::sync::transport::{
    DeviceRequest, PullPage, PushResult, SyncConfig, SyncState, SyncTransport,
};
use nexum_lib::sync::{SyncError, outbox, secret_get, secret_put};
use sync_support::{Flaky, KEY, NORMAL, ROTATE_FAILS, ROTATE_RACE_ONCE, SERVER_ERROR, tmp_path};
use uuid::Uuid;

/// One device: its database, device flows and engine on a shared server.
struct Node {
    _dir: tempfile::TempDir,
    db: Arc<Db>,
    devices: Devices,
    engine: Engine,
}

/// A device of `user` talking to `server` through `transport`.
fn node_with(transport: Arc<dyn SyncTransport>) -> Node {
    let dir = tempfile::tempdir().unwrap();
    let db = Arc::new(Db::open(&dir.path().join("n.db"), &KEY).unwrap());
    node_of(dir, db, transport)
}

/// `n`'s database after a restart, talking through `transport`.
fn node_on(n: &Node, transport: Arc<dyn SyncTransport>) -> Node {
    node_of(tempfile::tempdir().unwrap(), n.db.clone(), transport)
}

/// A device on `db`, with its files in `dir`.
fn node_of(dir: tempfile::TempDir, db: Arc<Db>, transport: Arc<dyn SyncTransport>) -> Node {
    let keys: KeyHandle = Arc::new(RwLock::new(None));
    let devices = Devices::new(db.clone(), transport.clone(), keys.clone());
    let engine = Engine::new(
        db.clone(),
        dir.path().to_path_buf(),
        transport,
        keys,
        Arc::new(RecordingSink::default()),
    );
    Node {
        _dir: dir,
        db,
        devices,
        engine,
    }
}

fn node(server: &Arc<FakeServer>) -> Node {
    node_with(Arc::new(server.user("u")))
}

/// The first device, set up and confirmed. Returns it and the recovery key text.
async fn first(server: &Arc<FakeServer>) -> (Node, String) {
    set_up(node(server)).await
}

/// The first device, signed in to account `sub` (bound) before its setup.
async fn first_bound(server: &Arc<FakeServer>, sub: &str) -> Node {
    let a = node(server);
    assert!(
        !bind_account(&a.db, sub).unwrap(),
        "no keys yet: just binds"
    );
    set_up(a).await.0
}

/// Sets up `a` as the first device and confirms the recovery key.
async fn set_up(a: Node) -> (Node, String) {
    let text = a.devices.setup().await.unwrap();
    let last = text.rsplit('-').next().unwrap().to_lowercase();
    a.devices.setup_confirm(&last).unwrap();
    (a, text)
}

/// Pairs `new` through `by` (the user compares equal codes and approves).
async fn pair(by: &Node, new: &Node) {
    new.devices.join_request().await.unwrap();
    assert_eq!(
        new.devices.join_poll().await.unwrap().step,
        JoinStep::Waiting
    );
    let p = by.devices.pending().await.unwrap();
    assert_eq!(p.len(), 1);
    let code_new = new.devices.join_poll().await.unwrap().code.unwrap();
    let p = by.devices.pending().await.unwrap();
    assert_eq!(p[0].code.as_deref(), Some(code_new.as_str()));
    by.devices.approve(p[0].id).await.unwrap();
    assert_eq!(
        new.devices.join_poll().await.unwrap().step,
        JoinStep::Approved
    );
    new.devices.join_finish().await.unwrap();
}

fn project_names(db: &Db) -> Vec<String> {
    projects::list(db)
        .unwrap()
        .into_iter()
        .map(|p| p.name)
        .collect()
}

/// Adds a project named after `name` and returns its name.
fn add_project(db: &Db, name: &str) -> String {
    let path: PathBuf = tmp_path(name);
    projects::add(db, &path).unwrap().name
}

#[tokio::test]
async fn pairing_end_to_end() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let b = node(&server);
    pair(&a, &b).await;

    let name = add_project(&a.db, "shared");
    a.engine.push_once().await.unwrap();
    b.engine.pull_once().await.unwrap();
    assert!(project_names(&b.db).contains(&name));

    // Both list two trusted devices; each knows which one it is.
    let list = b.devices.list().await.unwrap();
    assert_eq!(list.len(), 2);
    assert_eq!(list.iter().filter(|d| d.this_device).count(), 1);

    // Keys survive a restart: a new `Devices` on B's database loads them.
    let keys: KeyHandle = Arc::new(RwLock::new(None));
    let again = Devices::new(b.db.clone(), Arc::new(server.user("u")), keys.clone());
    assert!(again.load().unwrap());
    assert!(keys.read().unwrap().is_some());
}

#[tokio::test]
async fn setup_refuses_an_account_that_has_data_and_checks_the_last_group() {
    let server = FakeServer::strict();
    let (_a, _) = first(&server).await;
    let b = node(&server);
    assert!(matches!(
        b.devices.setup().await,
        Err(SyncError::Conflict(_))
    ));

    let c = node(&FakeServer::strict());
    c.devices.setup().await.unwrap();
    assert!(matches!(
        c.devices.setup_confirm("ZZZZ"),
        Err(SyncError::WrongRecoveryKey)
    ));
}

/// `a` after a restart: the same database and server, nothing kept in memory.
fn restarted(a: &Node, server: &Arc<FakeServer>) -> SyncParts {
    parts_for(a, Arc::new(server.user("u")))
}

/// Closed on the recovery-key screen: the same key is shown again, sync is
/// not reported as on, and confirming it turns sync on and forgets it.
#[tokio::test]
async fn setup_closed_before_confirming_shows_the_key_again() {
    let server = FakeServer::strict();
    let a = node(&server);
    let text = a.devices.setup().await.unwrap();
    store_sign_in(&a.db, "u");

    let parts = restarted(&a, &server);
    let st = status_of(&parts).await.unwrap();
    assert!(st.recovery_unconfirmed && !st.device_ready);
    assert_eq!(parts.devices.setup().await.unwrap(), text);
    let last = text.rsplit('-').next().unwrap();
    parts.devices.setup_confirm(last).unwrap();
    let st = status_of(&parts).await.unwrap();
    assert!(!st.recovery_unconfirmed && st.device_ready);
    assert_eq!(secret_get(&a.db, "recovery_key").unwrap(), None);
    assert!(a.db.with(outbox::is_enabled).unwrap());
    assert!(matches!(
        parts.devices.setup().await,
        Err(SyncError::Conflict(_))
    ));
}

/// Cut off with the list on the server and no keys here: setting up again
/// finishes that setup, and its recovery key works.
#[tokio::test]
async fn setup_cut_off_halfway_is_finished_by_setting_up_again() {
    let server = FakeServer::strict();
    let flaky = Arc::new(Flaky {
        inner: server.user("u"),
        mode: AtomicU8::new(ROTATE_FAILS),
    });
    let a = node_with(flaky);
    store_sign_in(&a.db, "u");
    let name = add_project(&a.db, "mine");
    assert!(a.devices.setup().await.is_err());

    let parts = restarted(&a, &server);
    let st = status_of(&parts).await.unwrap();
    assert_eq!(st.account_has_data, Some(false), "offers to set up");
    let text = parts.devices.setup().await.unwrap();
    parts
        .devices
        .setup_confirm(text.rsplit('-').next().unwrap())
        .unwrap();
    let again = node_on(&a, Arc::new(server.user("u")));
    assert!(again.devices.load().unwrap());
    again.engine.push_once().await.unwrap();
    let fresh = node(&server);
    fresh.devices.recover(&text).await.unwrap();
    fresh.engine.pull_once().await.unwrap();
    assert!(project_names(&fresh.db).contains(&name));
}

/// Another computer set the account up in the meantime: this one's unfinished
/// setup is dropped, so it can join.
#[tokio::test]
async fn an_unfinished_setup_gives_way_to_another_computers() {
    let server = FakeServer::strict();
    let a = node(&FakeServer::strict());
    a.devices.setup().await.unwrap();
    // As if cut off before anything reached the server.
    a.db.with(|c| c.execute("DELETE FROM sync_secrets WHERE name = 'epochs'", []))
        .unwrap();
    let (b, _) = first(&server).await;
    let late = node_on(&a, Arc::new(server.user("u")));
    assert!(matches!(
        late.devices.setup().await,
        Err(SyncError::Conflict(_))
    ));
    assert_eq!(secret_get(&a.db, "recovery_key").unwrap(), None);
    pair(&b, &late).await;
}

/// `Mitm` passes everything on as it is.
const HONEST: u8 = 0;
/// `Mitm` swaps the joining device.
const DEVICE: u8 = 1;
/// `Mitm` swaps the approver's nonce.
const APPROVER_NONCE: u8 = 2;

/// A server that swaps the joining device's keys (and commitment and
/// revealed nonce, consistently) for its own when the approver reads them, or
/// the approver's nonce when the joining device does.
struct Mitm {
    inner: FakeUser,
    fake: DevicePublic,
    nonce: PairingNonce,
    swap: AtomicU8,
}

impl Mitm {
    fn new(inner: FakeUser) -> Self {
        let kem = KemKeyPair::generate();
        let sign = SignKeyPair::generate();
        Self {
            inner,
            fake: DevicePublic {
                id: Uuid::now_v7(),
                kem: kem.public,
                sign: sign.public,
            },
            nonce: PairingNonce::generate(),
            swap: AtomicU8::new(DEVICE),
        }
    }

    /// One that swaps nothing until told to.
    fn honest(inner: FakeUser) -> Arc<Self> {
        let m = Self::new(inner);
        m.swap(HONEST);
        Arc::new(m)
    }

    /// Changes what is swapped from now on.
    fn swap(&self, what: u8) {
        self.swap.store(what, Ordering::SeqCst);
    }
}

#[async_trait]
impl SyncTransport for Mitm {
    async fn devices(&self) -> Result<Vec<DeviceRequest>, SyncError> {
        let mut v = self.inner.devices().await?;
        let swap = self.swap.load(Ordering::SeqCst);
        for r in &mut v {
            if swap == APPROVER_NONCE {
                r.approver_nonce = Some(self.nonce.clone());
            }
            if swap != DEVICE {
                continue;
            }
            r.device = DevicePublic {
                id: r.device.id,
                ..self.fake.clone()
            };
            r.commitment = commitment(&r.device, &self.nonce);
            if r.revealed_nonce.is_some() {
                r.revealed_nonce = Some(self.nonce.clone());
            }
        }
        Ok(v)
    }
    async fn push(&self, g: i64, r: &[RemoteRecord]) -> Result<PushResult, SyncError> {
        self.inner.push(g, r).await
    }
    async fn pull(&self, after: i64, limit: u32) -> Result<PullPage, SyncError> {
        self.inner.pull(after, limit).await
    }
    async fn rotate(&self, e: u32, h: &[Handout], r: &Handout) -> Result<(), SyncError> {
        self.inner.rotate(e, h, r).await
    }
    async fn trust_get(&self) -> Result<Option<TrustList>, SyncError> {
        self.inner.trust_get().await
    }
    async fn trust_put(&self, v: u64, l: &TrustList) -> Result<(), SyncError> {
        self.inner.trust_put(v, l).await
    }
    async fn request_device(&self, d: &DevicePublic, c: &[u8; 32]) -> Result<Uuid, SyncError> {
        self.inner.request_device(d, c).await
    }
    async fn answer_device(
        &self,
        r: Uuid,
        a: &SignPublic,
        n: &PairingNonce,
    ) -> Result<(), SyncError> {
        self.inner.answer_device(r, a, n).await
    }
    async fn reveal_device(&self, r: Uuid, n: &PairingNonce) -> Result<(), SyncError> {
        self.inner.reveal_device(r, n).await
    }
    async fn approve_device(&self, r: Uuid, h: &[Handout]) -> Result<(), SyncError> {
        self.inner.approve_device(r, h).await
    }
    async fn reject_device(&self, r: Uuid) -> Result<(), SyncError> {
        self.inner.reject_device(r).await
    }
    async fn remove_device(&self, d: Uuid) -> Result<(), SyncError> {
        self.inner.remove_device(d).await
    }
    async fn handouts(&self, d: Uuid) -> Result<Vec<Handout>, SyncError> {
        self.inner.handouts(d).await
    }
    async fn recovery_get(&self) -> Result<Option<DevicePublic>, SyncError> {
        self.inner.recovery_get().await
    }
    async fn recovery_put(&self, p: &DevicePublic) -> Result<(), SyncError> {
        self.inner.recovery_put(p).await
    }
    async fn state(&self) -> Result<SyncState, SyncError> {
        self.inner.state().await
    }
    async fn wipe(&self) -> Result<(), SyncError> {
        self.inner.wipe().await
    }
    async fn queue_claim(&self, item: Uuid, device: Uuid) -> Result<bool, SyncError> {
        self.inner.queue_claim(item, device).await
    }
    async fn account_delete(&self) -> Result<(), SyncError> {
        self.inner.account_delete().await
    }

    async fn enroll(&self, d: Uuid, h: &str, s: &Signature) -> Result<(), SyncError> {
        self.inner.enroll(d, h, s).await
    }
    async fn trust_put_recovered(
        &self,
        v: u64,
        l: &TrustList,
        p: &Signature,
    ) -> Result<(), SyncError> {
        self.inner.trust_put_recovered(v, l, p).await
    }
    fn set_device(&self, d: Option<(Uuid, String)>) {
        self.inner.set_device(d)
    }
}

#[tokio::test]
async fn server_swapped_key_shows_different_codes() {
    let server = FakeServer::strict();
    let a = node_with(Arc::new(Mitm::new(server.user("u"))));
    a.devices.setup().await.unwrap();
    let b = node(&server);
    b.devices.join_request().await.unwrap();
    a.devices.pending().await.unwrap();
    let code_b = b.devices.join_poll().await.unwrap().code.unwrap();
    let code_a = a.devices.pending().await.unwrap()[0].code.clone().unwrap();
    assert_ne!(code_a, code_b, "a swapped key must show a different code");
}

/// The codes matched, then the server puts its own device in the request for
/// the approval: nothing is signed and no key is handed out.
#[tokio::test]
async fn device_swapped_after_the_codes_matched_is_not_approved() {
    let server = FakeServer::strict();
    let evil = Mitm::honest(server.user("u"));
    let (a, _) = set_up(node_with(evil.clone())).await;
    let b = node(&server);
    b.devices.join_request().await.unwrap();
    a.devices.pending().await.unwrap();
    let code_b = b.devices.join_poll().await.unwrap().code;
    let shown = a.devices.pending().await.unwrap().remove(0);
    assert_eq!(shown.code, code_b);
    evil.swap(DEVICE);
    assert!(matches!(
        a.devices.approve(shown.id).await,
        Err(SyncError::CodeMismatch)
    ));
    let list = server.user("u").trust_get().await.unwrap().unwrap();
    assert_eq!(list.version, 2, "no new entry");
    // The device whose code was shown can still be approved.
    evil.swap(HONEST);
    a.devices.approve(shown.id).await.unwrap();
    b.devices.join_finish().await.unwrap();
}

/// Once the approver's nonce is out, a server could look for keys that give
/// the code it wants: a commitment that changes after that shows no code.
#[tokio::test]
async fn commitment_changed_after_the_answer_is_tampering() {
    let server = FakeServer::strict();
    let evil = Mitm::honest(server.user("u"));
    let (a, _) = set_up(node_with(evil.clone())).await;
    let b = node(&server);
    b.devices.join_request().await.unwrap();
    a.devices.pending().await.unwrap();
    b.devices.join_poll().await.unwrap();
    evil.swap(DEVICE);
    let seen = a.devices.pending().await.unwrap().remove(0);
    assert!(seen.tampered);
    assert_eq!(seen.code, None);
}

/// The same on the joining side: its own nonce is out after the first answer
/// it saw, so the approver's nonce may not change any more.
#[tokio::test]
async fn approver_nonce_changed_after_the_reveal_is_refused() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let evil = Mitm::honest(server.user("u"));
    let b = node_with(evil.clone());
    b.devices.join_request().await.unwrap();
    a.devices.pending().await.unwrap();
    b.devices.join_poll().await.unwrap();
    evil.swap(APPROVER_NONCE);
    assert!(matches!(
        b.devices.join_poll().await,
        Err(SyncError::Untrusted)
    ));
}

#[tokio::test]
async fn approve_twice_is_noop() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let b = node(&server);
    pair(&a, &b).await;
    let id = a.devices.pending().await.unwrap();
    assert!(id.is_empty(), "approved requests are no longer pending");
    let req = server.user("u").devices().await.unwrap()[0].id;
    let before = server.user("u").trust_get().await.unwrap().unwrap().version;
    a.devices.approve(req).await.unwrap();
    let after = server.user("u").trust_get().await.unwrap().unwrap().version;
    assert_eq!(before, after, "no second trust entry");
}

#[tokio::test]
async fn two_pending_devices_get_distinct_codes() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let (b, c) = (node(&server), node(&server));
    b.devices.join_request().await.unwrap();
    c.devices.join_request().await.unwrap();
    a.devices.pending().await.unwrap();
    let code_b = b.devices.join_poll().await.unwrap().code.unwrap();
    let code_c = c.devices.join_poll().await.unwrap().code.unwrap();
    assert_ne!(code_b, code_c);
    let mut seen: Vec<String> = a
        .devices
        .pending()
        .await
        .unwrap()
        .into_iter()
        .filter_map(|p| p.code)
        .collect();
    seen.sort();
    let mut want = vec![code_b, code_c];
    want.sort();
    assert_eq!(seen, want);
}

#[tokio::test]
async fn recover_with_no_device_left() {
    let server = FakeServer::strict();
    let (a, text) = first(&server).await;
    let name = add_project(&a.db, "kept");
    a.engine.push_once().await.unwrap();
    drop(a); // every device is lost

    let fresh = node(&server);
    fresh.devices.recover(&text).await.unwrap();
    fresh.engine.pull_once().await.unwrap();
    assert!(project_names(&fresh.db).contains(&name));
}

#[tokio::test]
async fn wrong_recovery_key_is_refused() {
    let server = FakeServer::strict();
    let (_a, _) = first(&server).await;
    let (_other, other_text) = first(&FakeServer::strict()).await;
    let fresh = node(&server);
    assert!(matches!(
        fresh.devices.recover(&other_text).await,
        Err(SyncError::WrongRecoveryKey)
    ));
    assert!(matches!(
        fresh.devices.recover("not a key").await,
        Err(SyncError::WrongRecoveryKey)
    ));
}

#[tokio::test]
async fn tampered_recovery_public_key_is_detected() {
    // The server itself is the attacker here, so it skips its own device check.
    let server = FakeServer::new();
    let (_a, text) = first(&server).await;
    // The server swaps the stored recovery publics for its own.
    let kem = KemKeyPair::generate();
    let sign = SignKeyPair::generate();
    server
        .user("u")
        .recovery_put(&DevicePublic {
            id: Uuid::nil(),
            kem: kem.public,
            sign: sign.public,
        })
        .await
        .unwrap();
    let fresh = node(&server);
    assert!(matches!(
        fresh.devices.recover(&text).await,
        Err(SyncError::Untrusted)
    ));
}

#[tokio::test]
async fn removed_device_cannot_read_new_or_write() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let b = node(&server);
    pair(&a, &b).await;
    let b_id = b
        .devices
        .list()
        .await
        .unwrap()
        .into_iter()
        .find(|d| d.this_device)
        .unwrap()
        .id;

    a.devices.remove(b_id).await.unwrap();
    assert_eq!(a.devices.list().await.unwrap().len(), 1);

    let secret = add_project(&a.db, "after-removal");
    a.engine.push_once().await.unwrap();
    let _ = b.engine.pull_once().await;
    assert!(
        !project_names(&b.db).contains(&secret),
        "B can't read new data"
    );

    add_project(&b.db, "from-removed");
    assert!(matches!(
        b.engine.push_once().await,
        Err(SyncError::Removed)
    ));
}

/// Device A, whose transport can misbehave, with B and C paired.
async fn three(server: &Arc<FakeServer>) -> (Node, Arc<Flaky>, Node, Node) {
    let flaky = Arc::new(Flaky {
        inner: server.user("u"),
        mode: AtomicU8::new(NORMAL),
    });
    let (a, _) = set_up(node_with(flaky.clone())).await;
    let (b, c) = (node(server), node(server));
    pair(&a, &b).await;
    pair(&a, &c).await;
    (a, flaky, b, c)
}

/// The id of `n` in the trust list.
async fn id_of(n: &Node) -> Uuid {
    let list = n.devices.list().await.unwrap();
    list.into_iter().find(|d| d.this_device).unwrap().id
}

/// `from` writes something new: `gone` can't read it, `kept` can.
async fn assert_locked_out(from: &Node, gone: &Node, kept: &Node) {
    let secret = add_project(&from.db, "after-removal");
    from.engine.push_once().await.unwrap();
    let _ = gone.engine.pull_once().await;
    assert!(!project_names(&gone.db).contains(&secret));
    kept.engine.pull_once().await.unwrap();
    assert!(project_names(&kept.db).contains(&secret));
}

/// The removal is in the trust list but the key change failed: removing again
/// changes the key.
#[tokio::test]
async fn a_removal_cut_off_before_the_new_key_can_be_retried() {
    let server = FakeServer::strict();
    let (a, flaky, b, c) = three(&server).await;
    let b_id = id_of(&b).await;
    flaky.mode.store(ROTATE_FAILS, Ordering::SeqCst);
    assert!(a.devices.remove(b_id).await.is_err());
    flaky.mode.store(NORMAL, Ordering::SeqCst);
    a.devices.remove(b_id).await.unwrap();
    assert_locked_out(&a, &b, &c).await;
}

/// Nobody has to remove it again: any remaining device finishes the removal
/// when it next looks, and looks only once when there is nothing to finish.
#[tokio::test]
async fn a_removal_cut_off_is_finished_by_any_device() {
    let server = FakeServer::strict();
    let (a, flaky, b, c) = three(&server).await;
    let b_id = id_of(&b).await;
    a.devices.finish_removals().await.unwrap();
    flaky.mode.store(ROTATE_FAILS, Ordering::SeqCst);
    assert!(a.devices.remove(b_id).await.is_err());
    assert!(a.devices.finish_removals().await.is_err(), "still offline");
    c.devices.finish_removals().await.unwrap();
    assert_locked_out(&c, &b, &a).await;

    flaky.mode.store(NORMAL, Ordering::SeqCst);
    a.devices.finish_removals().await.unwrap();
    let calls = server.calls("trust_get");
    a.devices.finish_removals().await.unwrap();
    assert_eq!(server.calls("trust_get"), calls);
    assert_eq!(server.calls("rotate"), 2, "setup's and one for the removal");
}

/// Another device started an epoch at the same moment: caught up, then one more.
#[tokio::test]
async fn a_removal_that_loses_the_race_for_the_epoch_takes_the_next() {
    let server = FakeServer::strict();
    let (a, flaky, b, c) = three(&server).await;
    let b_id = id_of(&b).await;
    flaky.mode.store(ROTATE_RACE_ONCE, Ordering::SeqCst);
    a.devices.remove(b_id).await.unwrap();
    let st = server.user("u").state().await.unwrap();
    assert_eq!(st.current_epoch, 3);
    assert_locked_out(&a, &b, &c).await;
}

#[tokio::test]
async fn offline_trusted_device_reencrypts_after_rotation() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let (b, c) = (node(&server), node(&server));
    pair(&a, &b).await;
    pair(&a, &c).await;
    let c_id = c
        .devices
        .list()
        .await
        .unwrap()
        .into_iter()
        .find(|d| d.this_device)
        .unwrap()
        .id;

    // B queues a change while offline, then A removes C (new epoch).
    let name = add_project(&b.db, "offline-edit");
    a.devices.remove(c_id).await.unwrap();

    b.engine.push_once().await.unwrap();
    a.engine.pull_once().await.unwrap();
    assert!(project_names(&a.db).contains(&name));
}

#[tokio::test]
async fn removed_offline_device_shows_removed() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let b = node(&server);
    pair(&a, &b).await;
    let b_id = b
        .devices
        .list()
        .await
        .unwrap()
        .into_iter()
        .find(|d| d.this_device)
        .unwrap()
        .id;

    add_project(&b.db, "queued-offline");
    a.devices.remove(b_id).await.unwrap();
    let err = b.engine.push_once().await.unwrap_err();
    assert!(matches!(err, SyncError::Removed));
    assert_eq!(err.code(), "sync.removed");
}

#[tokio::test]
async fn wipe_then_start_again() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    add_project(&a.db, "old");
    a.engine.push_once().await.unwrap();
    a.devices.wipe().await.unwrap();
    assert!(server.user("u").trust_get().await.unwrap().is_none());
    let text = a.devices.setup().await.unwrap();
    assert!(!text.is_empty());
    let last = text.rsplit('-').next().unwrap();
    a.devices.setup_confirm(last).unwrap();
    add_project(&a.db, "new");
    a.engine.push_once().await.unwrap();
}

#[tokio::test]
async fn data_from_before_setup_uploads() {
    let server = FakeServer::strict();
    let a = node(&server);
    let name = add_project(&a.db, "before-setup");
    let text = a.devices.setup().await.unwrap();
    a.devices
        .setup_confirm(text.rsplit('-').next().unwrap())
        .unwrap();
    a.engine.push_once().await.unwrap();
    let b = node(&server);
    pair(&a, &b).await;
    b.engine.pull_once().await.unwrap();
    assert!(project_names(&b.db).contains(&name));
}

/// A Nexum sign-in for account `sub`, stored straight in `db` (fresh access
/// token, no refresh token, so nothing calls the network).
fn store_sign_in(db: &Db, sub: &str) {
    let t = serde_json::json!({"access": "a", "refresh": null, "expires_at": i64::MAX / 2,
                               "email": "user@example.com", "sub": sub});
    secret_put(db, "session_tokens", t.to_string().as_bytes()).unwrap();
}

/// The app's sync parts on `n`'s database, talking through `transport`.
fn parts_for(n: &Node, transport: Arc<dyn SyncTransport>) -> SyncParts {
    let cfg = SyncConfig {
        sync_url: "http://127.0.0.1:9".into(),
        client_id: "nexum-desktop".into(),
    };
    let auth = Arc::new(AppAuth::new(cfg, n.db.clone()).unwrap());
    SyncParts::build(n.db.clone(), n._dir.path().to_path_buf(), auth, transport)
}

/// Whether the database still holds sync keys.
fn has_keys(db: &Arc<Db>, server: &Arc<FakeServer>) -> bool {
    Devices::new(db.clone(), Arc::new(server.user("u")), KeyHandle::default())
        .load()
        .unwrap()
}

/// The `sync_state` value of `account`, if any.
fn bound_account(db: &Db) -> Option<String> {
    use rusqlite::OptionalExtension;
    db.with(|c| {
        c.query_row(
            "SELECT value FROM sync_state WHERE key = 'account'",
            [],
            |r| r.get(0),
        )
        .optional()
    })
    .unwrap()
}

#[tokio::test]
async fn new_account_drops_old_keys() {
    let server = FakeServer::strict();
    let a = first_bound(&server, "a").await;
    assert!(!bind_account(&a.db, "a").unwrap());
    add_project(&a.db, "queued");

    assert!(bind_account(&a.db, "b").unwrap(), "another account");
    a.devices.forget().unwrap();
    assert!(!has_keys(&a.db, &server));
    let queued: i64 =
        a.db.with(|c| c.query_row("SELECT count(*) FROM sync_outbox", [], |r| r.get(0)))
            .unwrap();
    assert_eq!(queued, 0);
    assert!(!bind_account(&a.db, "b").unwrap());
    assert_eq!(bound_account(&a.db).as_deref(), Some("b"));
}

#[tokio::test]
async fn account_deleted_forgets_locally() {
    let server = FakeServer::strict();
    let a = first_bound(&server, "u").await;
    store_sign_in(&a.db, "u");
    let name = add_project(&a.db, "kept");
    let parts = parts_for(&a, Arc::new(server.user("u")));

    // Deleted from another computer.
    server.user("u").account_delete().await.unwrap();
    let err = a.engine.push_once().await.unwrap_err();
    assert!(matches!(err, SyncError::AccountDeleted), "{err:?}");
    assert_eq!(err.code(), "sync.account_deleted");

    forget_account_locally(&parts).await.unwrap();
    assert!(!parts.auth.status().await.unwrap().signed_in);
    assert!(!has_keys(&a.db, &server));
    assert_eq!(bound_account(&a.db), None);
    assert!(project_names(&a.db).contains(&name));
}

#[tokio::test]
async fn delete_account_failure_changes_nothing() {
    let server = FakeServer::strict();
    let a = first_bound(&server, "u").await;
    store_sign_in(&a.db, "u");
    let flaky = Arc::new(Flaky {
        inner: server.user("u"),
        mode: AtomicU8::new(SERVER_ERROR),
    });
    let parts = parts_for(&a, flaky.clone());

    assert!(matches!(
        delete_account(&parts).await,
        Err(SyncError::Server(_))
    ));
    assert!(parts.auth.status().await.unwrap().signed_in);
    assert!(has_keys(&a.db, &server));
    assert_eq!(bound_account(&a.db).as_deref(), Some("u"));

    // Retried once the server is back: gone there, forgotten here.
    flaky.mode.store(NORMAL, Ordering::SeqCst);
    delete_account(&parts).await.unwrap();
    assert!(!parts.auth.status().await.unwrap().signed_in);
    assert!(!has_keys(&a.db, &server));
    assert!(matches!(
        server.user("u").trust_get().await,
        Err(SyncError::AccountDeleted)
    ));
}

#[tokio::test]
async fn no_keys_no_binding_just_binds() {
    let a = node(&FakeServer::strict());
    assert!(!bind_account(&a.db, "a").unwrap());
    assert_eq!(bound_account(&a.db).as_deref(), Some("a"));
    // Without keys there is nothing to protect: another account just rebinds.
    assert!(!bind_account(&a.db, "b").unwrap());
    assert_eq!(bound_account(&a.db).as_deref(), Some("b"));
}

/// Keys from before account binding existed belong to an unknown account:
/// sign-in must drop them, even for the same account.
#[tokio::test]
async fn unbound_keys_are_dropped_on_sign_in() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    add_project(&a.db, "queued");
    assert!(
        bind_account(&a.db, "u").unwrap(),
        "unbound keys: must forget"
    );
    assert_eq!(
        bound_account(&a.db),
        None,
        "nothing stored until the keys are gone"
    );
    let parts = parts_for(&a, Arc::new(server.user("u")));
    bind_signed_in(&parts, Some("u")).unwrap();
    assert!(!has_keys(&a.db, &server));
    assert_eq!(bound_account(&a.db).as_deref(), Some("u"));
    // Old stores without an account id skip the check entirely.
    bind_signed_in(&parts, None).unwrap();
    assert_eq!(bound_account(&a.db).as_deref(), Some("u"));
}

#[tokio::test]
async fn removed_device_cannot_wipe_the_account() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    let b = node(&server);
    pair(&a, &b).await;
    let b_id = b
        .devices
        .list()
        .await
        .unwrap()
        .into_iter()
        .find(|d| d.this_device)
        .unwrap()
        .id;
    a.devices.remove(b_id).await.unwrap();
    assert!(matches!(b.devices.wipe().await, Err(SyncError::Removed)));
    assert!(!server.enrolled("u").contains(&b_id));
}

#[tokio::test]
async fn device_set_up_before_the_update_enrolls_on_start() {
    let server = FakeServer::strict();
    let (a, _) = first(&server).await;
    // As if set up by an older version: keys stored, no device secret.
    a.db.tx(|c| {
        c.execute("DELETE FROM sync_secrets WHERE name = 'device_secret'", [])?;
        Ok(())
    })
    .unwrap();
    let transport = Arc::new(server.user("u"));
    let keys: KeyHandle = Arc::new(RwLock::new(None));
    let again = Devices::new(a.db.clone(), transport.clone(), keys);
    assert!(again.load().unwrap());
    // Without a secret its writes are refused...
    assert!(matches!(
        transport.push(0, &[]).await,
        Err(SyncError::Removed)
    ));
    again.ensure_enrolled().await.unwrap();
    // ...and after enrolling they go through.
    transport.push(0, &[]).await.unwrap();
}
