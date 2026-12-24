// The connection to one computer: HTTPS that trusts exactly the certificate whose fingerprint was in the QR code, so
// nobody else on the WiFi can pose as the computer. The token is only sent once that check has passed.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::{verify_tls12_signature, verify_tls13_signature, CryptoProvider};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, DigitallySignedStruct, SignatureScheme};
use serde::{Deserialize, Serialize, Serializer};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream, UdpSocket};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const CONNECT: Duration = Duration::from_millis(1500);
const REQUEST: Duration = Duration::from_secs(5);
const LISTEN: Duration = Duration::from_secs(150); // the computer answers within 120 (LISTEN_MS in bridge/server.js)
const KNOCK: Duration = Duration::from_millis(600); // per address while looking for the computer
const FIND_EVERY: Duration = Duration::from_secs(10);
const MAX_HOSTS: usize = 4;

static LAST_FIND: Mutex<Option<Instant>> = Mutex::new(None);

#[derive(Debug)]
pub enum LinkError {
    Link,    // not a pairing code of ours
    Expired, // the code was used, wrong or too old
    Away,    // nobody answers with the right certificate
    Revoked, // the computer no longer knows this phone
    Failed(String),
}

// The page gets one word it has a text for.
impl Serialize for LinkError {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(match self {
            Self::Link => "link",
            Self::Expired => "expired",
            Self::Away => "away",
            Self::Revoked => "revoked",
            Self::Failed(why) => {
                eprintln!("desk panel: {why}");
                "failed"
            }
        })
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Link {
    host: Ipv4Addr,
    port: u16,
    pin: String, // SHA-256 of the certificate, base64url
    token: String,
    pub computer: String,
    #[serde(skip)]
    agent: Option<ureq::Agent>,
}

#[derive(Debug)]
struct Pinned {
    pin: [u8; 32],
    crypto: Arc<CryptoProvider>,
}

impl ServerCertVerifier for Pinned {
    fn verify_server_cert(
        &self,
        cert: &CertificateDer<'_>,
        _: &[CertificateDer<'_>],
        _: &ServerName<'_>,
        _: &[u8],
        _: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        if Sha256::digest(cert.as_ref()).as_slice() == self.pin {
            return Ok(ServerCertVerified::assertion());
        }
        Err(rustls::Error::InvalidCertificate(
            CertificateError::ApplicationVerificationFailure,
        ))
    }

    // The signatures prove that the other side holds the certificate's key: without them the pin would mean nothing.
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls12_signature(
            message,
            cert,
            dss,
            &self.crypto.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        verify_tls13_signature(
            message,
            cert,
            dss,
            &self.crypto.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.crypto
            .signature_verification_algorithms
            .supported_schemes()
    }
}

fn pin_of(text: &str) -> Option<[u8; 32]> {
    URL_SAFE_NO_PAD.decode(text).ok()?.try_into().ok()
}

#[allow(deprecated)] // ring has no post-quantum keys; the other provider needs a C toolchain per phone platform
fn agent(pin: &str) -> Result<ureq::Agent, LinkError> {
    let crypto = Arc::new(rustls::crypto::ring::default_provider());
    let verifier = Pinned {
        pin: pin_of(pin).ok_or(LinkError::Link)?,
        crypto: crypto.clone(),
    };
    let config = rustls::ClientConfig::builder_with_provider(crypto)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| LinkError::Failed(e.to_string()))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(verifier))
        .with_no_client_auth();
    Ok(ureq::AgentBuilder::new()
        .tls_config(Arc::new(config))
        .timeout_connect(CONNECT)
        .timeout(REQUEST)
        .redirects(0)
        .try_proxy_from_env(false)
        .build())
}

fn answer(r: Result<ureq::Response, ureq::Error>) -> Result<String, LinkError> {
    match r {
        Ok(r) => r.into_string().map_err(|_| LinkError::Away),
        Err(ureq::Error::Status(401, _)) => Err(LinkError::Revoked),
        Err(ureq::Error::Status(code, _)) => Err(LinkError::Failed(format!("HTTP {code}"))),
        Err(ureq::Error::Transport(_)) => Err(LinkError::Away),
    }
}

struct Code {
    hosts: Vec<Ipv4Addr>,
    port: u16,
    pin: String,
    code: String,
}

// deskpanel://pair?h=<addresses>&p=<port>&f=<fingerprint>&c=<code>, with addresses on a private network only
fn parse(link: &str) -> Option<Code> {
    let query = link.strip_prefix("deskpanel://pair?")?;
    let part = |key: &str| {
        query
            .split('&')
            .find_map(|p| p.strip_prefix(key)?.strip_prefix('='))
    };
    let hosts: Vec<Ipv4Addr> = part("h")?
        .split(',')
        .map(|h| h.parse().ok().filter(Ipv4Addr::is_private))
        .collect::<Option<_>>()?;
    let code = part("c")?;
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let good =
        hosts.len() <= MAX_HOSTS && (16..=64).contains(&code.len()) && code.chars().all(plain);
    good.then_some(Code {
        hosts,
        port: part("p")?.parse().ok().filter(|p| *p > 0)?,
        pin: part("f").filter(|f| pin_of(f).is_some())?.to_string(),
        code: code.to_string(),
    })
}

pub fn pair(link: &str, name: &str) -> Result<Link, LinkError> {
    let code = parse(link).ok_or(LinkError::Link)?;
    let agent = agent(&code.pin)?;
    for host in &code.hosts {
        let body = json!({ "code": code.code, "name": name }).to_string();
        let sent = agent
            .post(&format!("https://{host}:{}/pair", code.port))
            .set("Content-Type", "application/json")
            .send_string(&body);
        let text = match sent {
            Err(ureq::Error::Status(403, _)) => return Err(LinkError::Expired),
            Err(ureq::Error::Transport(_)) => continue, // another address of the same computer may answer
            r => answer(r)?,
        };
        let got: Value =
            serde_json::from_str(&text).map_err(|e| LinkError::Failed(e.to_string()))?;
        let (Some(token), Some(computer)) = (got["token"].as_str(), got["computer"].as_str())
        else {
            return Err(LinkError::Failed("no token in the answer".into()));
        };
        return Ok(Link {
            host: *host,
            port: code.port,
            pin: code.pin,
            token: token.to_string(),
            computer: computer.to_string(),
            agent: Some(agent),
        });
    }
    Err(LinkError::Away)
}

impl Link {
    pub fn load(file: &Path) -> Option<Self> {
        let mut link: Self = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
        link.agent = Some(agent(&link.pin).ok()?);
        Some(link)
    }

    pub fn save(&self, file: &Path) -> Result<(), LinkError> {
        let failed = |e: std::io::Error| LinkError::Failed(e.to_string());
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(failed)?;
        }
        let text = serde_json::to_string(self).map_err(|e| LinkError::Failed(e.to_string()))?;
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, text).map_err(failed)?;
        std::fs::rename(&tmp, file).map_err(failed)?;
        #[cfg(target_os = "ios")]
        keep_out_of_backups(file)?;
        Ok(())
    }

    fn request(&self, method: &str, path: &str) -> Result<ureq::Request, LinkError> {
        let agent = self.agent.as_ref().ok_or(LinkError::Away)?;
        Ok(agent
            .request(
                method,
                &format!("https://{}:{}/{path}", self.host, self.port),
            )
            .set("Authorization", &format!("Bearer {}", self.token)))
    }

    pub fn get(&self, path: &str) -> Result<String, LinkError> {
        answer(self.request("GET", path)?.call())
    }

    pub fn post(&self, path: &str, body: &Value) -> Result<String, LinkError> {
        answer(
            self.request("POST", path)?
                .set("Content-Type", "application/json")
                .send_string(&body.to_string()),
        )
    }

    // The next news for notifications, which the computer holds back until there is some.
    // shortcut: asks at the last address only; looking for a moved computer is left to the app on screen, so that a
    // phone in a pocket never knocks on every address of somebody else's WiFi.
    #[cfg_attr(not(target_os = "android"), allow(dead_code))] // called from notify.rs, on Android only
    pub fn listen(&self, after: i64) -> Result<String, LinkError> {
        answer(
            self.request("POST", "listen")?
                .timeout(LISTEN)
                .set("Content-Type", "application/json")
                .send_string(&json!({ "after": after }).to_string()),
        )
    }

    // The computer got another address: knocks on the port at every address around this phone, then asks those that
    // open. Only the computer has the certificate, so a wrong one never gets the token.
    // shortcut: looks through the phone's own /24 only, use mDNS if larger networks matter.
    pub fn find(&self) -> Option<Self> {
        {
            let mut last = LAST_FIND.lock().unwrap_or_else(|e| e.into_inner());
            if last.is_some_and(|at| at.elapsed() < FIND_EVERY) {
                return None;
            }
            *last = Some(Instant::now());
        }
        let [a, b, c, _] = my_address(self.host)?.octets();
        // In two halves: an iPhone app may have no more than 256 files and connections open.
        let open = [1..=127, 128..=254].into_iter().flat_map(|half| {
            let knocks: Vec<_> = half
                .map(|d| {
                    let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(a, b, c, d)), self.port);
                    std::thread::spawn(move || {
                        TcpStream::connect_timeout(&addr, KNOCK)
                            .is_ok()
                            .then_some(d)
                    })
                })
                .collect();
            knocks.into_iter().filter_map(|k| k.join().ok().flatten())
        });
        open.map(|d| Self {
            host: Ipv4Addr::new(a, b, c, d),
            ..self.clone()
        })
        .find(|l| !matches!(l.get("panel"), Err(LinkError::Away)))
    }
}

// The token belongs to this phone only, so it stays out of iCloud and computer backups (Android: allowBackup).
#[cfg(target_os = "ios")]
fn keep_out_of_backups(file: &Path) -> Result<(), LinkError> {
    use objc2_foundation::{NSNumber, NSString, NSURLIsExcludedFromBackupKey, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()));
    let yes = NSNumber::new_bool(true);
    unsafe { url.setResourceValue_forKey_error(Some(&yes), NSURLIsExcludedFromBackupKey) }
        .map_err(|e| LinkError::Failed(e.to_string()))
}

// This phone's address on the way to the computer. Connecting a UDP socket sends nothing; it only picks the route.
fn my_address(to: Ipv4Addr) -> Option<Ipv4Addr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect((to, 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        IpAddr::V4(ip) if ip.is_private() => Some(ip),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PIN: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    fn link(h: &str, p: &str, f: &str, c: &str) -> String {
        format!("deskpanel://pair?h={h}&p={p}&f={f}&c={c}")
    }

    #[test]
    fn reads_a_pairing_link() {
        let c = parse(&link(
            "192.168.1.5,10.0.0.2",
            "47822",
            PIN,
            "abcdefghijklmnop-_1234",
        ))
        .unwrap();
        assert_eq!(c.hosts.len(), 2);
        assert_eq!((c.port, c.pin.as_str()), (47822, PIN));
    }

    #[test]
    fn refuses_other_codes_and_addresses_off_the_local_network() {
        let code = "abcdefghijklmnop";
        for bad in [
            "https://example.com".to_string(),
            link("8.8.8.8", "47822", PIN, code),
            link("192.168.1.5,evil.example", "47822", PIN, code),
            link("192.168.1.5", "0", PIN, code),
            link("192.168.1.5", "99999", PIN, code),
            link("192.168.1.5", "47822", "short", code),
            link("192.168.1.5", "47822", PIN, "short"),
            link("192.168.1.5", "47822", PIN, "abcdefghijklmnop\"}"),
        ] {
            assert!(parse(&bad).is_none(), "{bad}");
        }
    }

    // Against the real listener: tests/phone-link.test.mjs starts one and gives the link from its QR code.
    #[test]
    #[ignore]
    fn pairs_and_talks_only_to_the_pinned_computer() {
        let code = std::env::var("PHONE_LINK").expect("run by tests/phone-link.test.mjs");
        let other = code.replace(&parse(&code).unwrap().pin, PIN);
        assert!(matches!(pair(&other, "x"), Err(LinkError::Away)));
        let l = pair(&code, "Rust").unwrap();
        assert!(matches!(pair(&code, "x"), Err(LinkError::Expired)));
        assert_eq!(l.get("panel").unwrap(), r#"{"hello":"Rust"}"#);
        let stranger = Link {
            agent: Some(agent(PIN).unwrap()),
            ..l.clone()
        };
        assert!(matches!(stranger.get("panel"), Err(LinkError::Away)));

        let file =
            std::env::temp_dir().join(format!("desk-panel-link-{}.json", std::process::id()));
        l.save(&file).unwrap();
        let l = Link::load(&file).unwrap();
        std::fs::remove_file(&file).unwrap();

        let [a, b, c, d] = l.host.octets();
        let moved = Link {
            host: Ipv4Addr::new(a, b, c, if d == 253 { 252 } else { 253 }),
            ..l.clone()
        };
        assert_eq!(moved.find().unwrap().host, l.host);
        assert!(moved.find().is_none(), "looked again at once");

        assert_eq!(l.listen(0).unwrap(), r#"{"hello":"Rust"}"#);
        assert!(matches!(moved.listen(0), Err(LinkError::Away)));

        l.post("forget", &json!({})).unwrap();
        assert!(matches!(l.get("panel"), Err(LinkError::Revoked)));
    }
}
