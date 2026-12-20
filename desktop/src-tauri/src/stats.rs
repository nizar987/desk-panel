// This computer's numbers for the panel, in the shape panel.sh prints on the Mac: cpu, mem, disk, net, batt, apps.
use serde_json::{json, Value};
use std::collections::HashMap;
use sysinfo::{Disks, Networks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

const TOP_APPS: usize = 20; // the activity tab lists apps by CPU; past this many they are noise

pub struct Stats {
    sys: Option<System>,
    nets: Option<Networks>,
}

impl Stats {
    pub fn new() -> Self {
        Stats {
            sys: System::new().ok(),
            nets: Networks::new_with_refreshed_list().ok(),
        }
    }

    pub fn sample(&mut self) -> Value {
        let (cpu, mem, apps) = match self.sys.as_mut() {
            Some(sys) => {
                sys.refresh_cpu_usage();
                sys.refresh_memory();
                sys.refresh_processes_specifics(
                    ProcessesToUpdate::All,
                    true,
                    ProcessRefreshKind::nothing()
                        .with_cpu()
                        .with_memory()
                        .with_exe(UpdateKind::OnlyIfNotSet),
                );
                let cpu = json!(sys.global_cpu_usage().clamp(0.0, 100.0).round());
                let mem = json!({ "used": sys.used_memory(), "total": sys.total_memory() });
                (cpu, mem, apps(sys))
            }
            None => (
                Value::Null,
                json!({ "used": null, "total": null }),
                json!([]),
            ),
        };
        json!({ "cpu": cpu, "mem": mem, "disk": disk(), "net": self.net(), "batt": self.batt(), "apps": apps })
    }

    // Bytes since boot over every interface but loopback; the widget turns them into a speed.
    fn net(&mut self) -> Value {
        let Some(nets) = self.nets.as_mut() else {
            return Value::Null;
        };
        nets.refresh(true);
        let (rx, tx) = nets
            .iter()
            .filter(|(name, _)| !is_loopback(&name.to_string_lossy()))
            .fold((0u64, 0u64), |(r, t), (_, d)| {
                (r + d.total_received(), t + d.total_transmitted())
            });
        json!({ "iface": "all", "rx": rx, "tx": tx })
    }

    // ac: plugged in. charging: filling up; a full battery or one held at its limit is only ac, like on the Mac.
    // The battery manager is made each time: it is not Send, and the panel asks once a second.
    fn batt(&self) -> Value {
        use starship_battery::State;
        let manager = starship_battery::Manager::new().ok();
        let Some(b) = manager
            .as_ref()
            .and_then(|m| m.batteries().ok())
            .and_then(|mut it| it.next())
            .and_then(|b| b.ok())
        else {
            return Value::Null; // a desktop PC: no battery line
        };
        let state = b.state();
        let pct = (b.state_of_charge().value * 100.0).round();
        json!({ "pct": pct, "charging": state == State::Charging, "ac": state != State::Discharging && state != State::Empty })
    }
}

fn is_loopback(name: &str) -> bool {
    name == "lo" || name.starts_with("lo0") || name.to_ascii_lowercase().contains("loopback")
}

// The system disk: / on Linux and the Mac, the Windows drive elsewhere.
fn disk() -> Value {
    let Ok(disks) = Disks::new_with_refreshed_list() else {
        return json!({ "total": null, "free": null });
    };
    let system = std::env::var("SystemDrive")
        .map(|d| format!("{d}\\"))
        .unwrap_or_else(|_| "/".into());
    let pick = disks
        .iter()
        .find(|d| {
            d.mount_point()
                .to_string_lossy()
                .eq_ignore_ascii_case(&system)
        })
        .or_else(|| disks.iter().next());
    match pick {
        Some(d) => json!({ "total": d.total_space(), "free": d.available_space() }),
        None => json!({ "total": null, "free": null }),
    }
}

// Running programs by name, helpers added up. CPU is divided by the core count so the apps add up to the CPU chart.
fn apps(sys: &System) -> Value {
    let cores = sys.cpus().len().max(1) as f32;
    let mut by: HashMap<String, (f32, u64)> = HashMap::new();
    for p in sys.processes().values() {
        let name = p.name().to_string_lossy();
        let name = name
            .strip_suffix(".exe")
            .or_else(|| name.strip_suffix(".EXE"))
            .unwrap_or(&name)
            .to_string();
        if name.is_empty() || p.memory() == 0 {
            continue; // kernel threads
        }
        let e = by.entry(name).or_default();
        e.0 += p.cpu_usage() / cores;
        e.1 += p.memory();
    }
    let mut list: Vec<_> = by.into_iter().collect();
    list.sort_by(|a, b| b.1 .0.total_cmp(&a.1 .0).then(b.1 .1.cmp(&a.1 .1)));
    list.truncate(TOP_APPS);
    list.into_iter()
        .map(|(name, (cpu, mem))| json!({ "name": name, "cpu": (cpu * 10.0).round() / 10.0, "mem": mem }))
        .collect()
}
