use crate::db::Database;
use crate::models::task::ScheduledTask;
use chrono::{Datelike, Local, TimeZone, Timelike};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub struct Scheduler {
    db: Arc<Mutex<Database>>,
    running: Arc<Mutex<bool>>,
}

impl Scheduler {
    pub fn new(db: Arc<Mutex<Database>>) -> Self {
        Scheduler {
            db,
            running: Arc::new(Mutex::new(false)),
        }
    }

    pub fn start(&self) {
        {
            let mut running = self.running.lock().unwrap();
            if *running {
                return;
            }
            *running = true;
        }

        let db = self.db.clone();
        let running = self.running.clone();

        thread::spawn(move || {
            // Run startup tasks immediately
            if let Ok(db_guard) = db.lock() {
                let _ = run_startup_tasks(&db_guard);
            }

            // 网络触发是「边沿触发」：只在断网→联网的那一刻执行一次，
            // 一直在线时不应该每 30 秒重复跑。
            let mut was_online: Option<bool> = None;

            loop {
                {
                    let r = running.lock().unwrap();
                    if !*r {
                        break;
                    }
                }

                thread::sleep(Duration::from_secs(30));

                let net_tasks = {
                    match db.lock() {
                        Ok(guard) => guard
                            .get_all_tasks()
                            .map(|list| {
                                list.into_iter()
                                    .filter(|t| t.enabled && t.trigger_type == "network")
                                    .collect::<Vec<_>>()
                            })
                            .unwrap_or_default(),
                        Err(_) => Vec::new(),
                    }
                };
                // 只有确实存在网络触发任务时才去探测，避免无谓的网络请求
                let online = if net_tasks.is_empty() {
                    false
                } else {
                    is_online(&net_tasks)
                };
                let just_connected = online && was_online == Some(false);
                was_online = Some(online);

                if let Ok(db_guard) = db.lock() {
                    let _ = check_and_run_tasks(&db_guard, just_connected);
                }
            }
        });
    }
}

fn run_startup_tasks(db: &Database) -> Result<(), String> {
    let tasks = db.get_all_tasks().map_err(|e| e.to_string())?;

    for task in tasks {
        if !task.enabled || task.trigger_type != "startup" {
            continue;
        }
        // “启动时”任务每次启动应用都执行，而不是有史以来只执行一次。
        execute_task(&task);
        let _ = db.mark_task_run(&task.id);
    }
    Ok(())
}

fn check_and_run_tasks(db: &Database, just_connected: bool) -> Result<(), String> {
    let tasks = db.get_all_tasks().map_err(|e| e.to_string())?;
    // 用户配置的时间是本地墙上时间，必须按本地时区判断，否则东八区会偏差 8 小时。
    let now = Local::now().timestamp();

    for task in tasks {
        if !task.enabled || task.trigger_type == "startup" {
            continue;
        }

        let should_run = match task.trigger_type.as_str() {
            "datetime" => should_run_datetime(&task, now),
            "periodic" => should_run_periodic(&task, now),
            "daily" => should_run_calendar(&task, "daily"),
            "weekly" => should_run_calendar(&task, "weekly"),
            "monthly" => should_run_calendar(&task, "monthly"),
            "network" => just_connected,
            "date" => should_run_date_only(&task, now),
            _ => false,
        };

        if should_run {
            execute_task(&task);
            let _ = db.mark_task_run(&task.id);
        }
    }
    Ok(())
}

/// 取任务里配置的探测目标（留空则用默认站点）
fn probe_url(task: &ScheduledTask) -> String {
    let config = task.trigger_config.trim();
    if config.is_empty() {
        "http://www.msftconnecttest.com/connecttest.txt".to_string()
    } else {
        config.to_string()
    }
}

/// 任一探测地址能连通就算“网络已连接”
fn is_online(tasks: &[ScheduledTask]) -> bool {
    let urls: Vec<String> = tasks.iter().map(probe_url).collect();
    for url in urls {
        if crate::commands::http::download(&url, 8 * 1024).is_ok() {
            return true;
        }
    }
    false
}

/// 仅匹配日期：`YYYY-MM-DD` 或 `MM-DD`（每年重复）。
/// 到达当天任意时刻执行一次，不要求具体时分。
fn should_run_date_only(task: &ScheduledTask, _now: i64) -> bool {
    let config = task.trigger_config.trim();
    if config.is_empty() {
        return false;
    }
    let today = Local::now().date_naive();
    let today_ymd = today.format("%Y-%m-%d").to_string();
    let today_md = today.format("%m-%d").to_string();

    let matches = config == today_ymd || config == today_md;
    if !matches {
        return false;
    }
    // 当天已执行过就不再重复
    if let Some(last_run) = task.last_run {
        if let Some(last) = Local.timestamp_opt(last_run, 0).single() {
            if last.date_naive() == today {
                return false;
            }
        }
    }
    true
}

fn should_run_datetime(task: &ScheduledTask, now: i64) -> bool {
    let datetime_str = task.trigger_config.trim();

    let target = if let Ok(dt) =
        chrono::NaiveDateTime::parse_from_str(datetime_str, "%Y-%m-%d %H:%M:%S")
    {
        Local
            .from_local_datetime(&dt)
            .single()
            .map(|d| d.timestamp())
    } else if let Ok(dt) = chrono::NaiveDateTime::parse_from_str(datetime_str, "%Y-%m-%d %H:%M") {
        Local
            .from_local_datetime(&dt)
            .single()
            .map(|d| d.timestamp())
    } else {
        None
    };
    let Some(target) = target else {
        return false;
    };

    if now >= target {
        if let Some(last_run) = task.last_run {
            last_run < target
        } else {
            true
        }
    } else {
        false
    }
}

fn should_run_periodic(task: &ScheduledTask, now: i64) -> bool {
    let interval_secs: i64 = match task.trigger_config.trim().parse() {
        Ok(v) => v,
        Err(_) => return false,
    };

    if interval_secs <= 0 {
        return false;
    }

    match task.last_run {
        Some(last_run) => (now - last_run) >= interval_secs,
        None => true,
    }
}

/// 每天 / 每周 / 每月任务：配置为 "HH:MM"（每天）或 "日期,HH:MM"（每周/每月）。
/// 周几使用 0=周一 … 6=周日；每月使用 1-31 的日期。
fn should_run_calendar(task: &ScheduledTask, kind: &str) -> bool {
    let config = task.trigger_config.trim();
    let (date_part, time_part) = if kind == "daily" {
        ("", config)
    } else {
        config.split_once(',').unwrap_or(("", config))
    };

    let parse_hhmm = |s: &str| -> Option<(u32, u32)> {
        let (h, m) = s.trim().split_once(':')?;
        let h = h.parse::<u32>().ok()?;
        let m = m.parse::<u32>().ok()?;
        if h < 24 && m < 60 {
            Some((h, m))
        } else {
            None
        }
    };
    let Some((hour, minute)) = parse_hhmm(time_part) else {
        return false;
    };

    let now = Local::now();
    if now.hour() < hour || (now.hour() == hour && now.minute() < minute) {
        return false;
    }
    // 同一天只触发一次，避免每 30 秒轮询重复执行。
    if let Some(last_run) = task.last_run {
        if let Some(last) = Local.timestamp_opt(last_run, 0).single() {
            if last.date_naive() == now.date_naive() {
                return false;
            }
        }
    }

    match kind {
        "daily" => true,
        "weekly" => date_part
            .trim()
            .parse::<u32>()
            .ok()
            .map(|d| d == now.weekday().num_days_from_monday())
            .unwrap_or(false),
        "monthly" => date_part
            .trim()
            .parse::<u32>()
            .ok()
            .map(|d| d == now.day())
            .unwrap_or(false),
        _ => false,
    }
}

fn execute_task(task: &ScheduledTask) {
    match task.task_type.as_str() {
        "launch" => {
            if let Some(ref target) = task.target {
                let _ = crate::launcher::open_target(target);
            }
        }
        "url" => {
            if let Some(ref target) = task.target {
                let _ = crate::launcher::open_url(target);
            }
        }
        "reminder" => {
            if let Some(ref target) = task.target {
                show_notification(&task.name, target);
            } else {
                show_notification(&task.name, "计划任务提醒");
            }
        }
        "system" => {
            if let Some(ref target) = task.target {
                match target.as_str() {
                    "lock" => {
                        let _ = std::process::Command::new("rundll32.exe")
                            .args(["user32.dll,LockWorkStation"])
                            .spawn();
                    }
                    "sleep" => unsafe {
                        windows_sys::Win32::System::Power::SetSuspendState(0, 0, 0);
                    },
                    "shutdown" => {
                        let _ = std::process::Command::new("shutdown")
                            .args(["/s", "/t", "0"])
                            .spawn();
                    }
                    "restart" => {
                        let _ = std::process::Command::new("shutdown")
                            .args(["/r", "/t", "0"])
                            .spawn();
                    }
                    "logoff" => {
                        let _ = std::process::Command::new("shutdown").args(["/l"]).spawn();
                    }
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

fn show_notification(title: &str, body: &str) {
    let script = format!(
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; \
         $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02); \
         $textNodes = $template.GetElementsByTagName('text'); \
         $textNodes.Item(0).AppendChild($template.CreateTextNode('{}')) | Out-Null; \
         $textNodes.Item(1).AppendChild($template.CreateTextNode('{}')) | Out-Null; \
         $toast = [Windows.UI.Notifications.ToastNotification]::new($template); \
         [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('GStart').Show($toast);",
        title.replace('\'', "''"),
        body.replace('\'', "''")
    );

    let _ = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .spawn();
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::task::ScheduledTask;

    fn task(trigger_type: &str, config: &str, last_run: Option<i64>) -> ScheduledTask {
        ScheduledTask {
            id: "t1".into(),
            name: "test".into(),
            task_type: "reminder".into(),
            target: None,
            trigger_type: trigger_type.into(),
            trigger_config: config.into(),
            enabled: true,
            last_run,
            created_at: 0,
        }
    }

    #[test]
    fn periodic_rejects_invalid_interval() {
        assert!(!should_run_periodic(
            &task("periodic", "0", None),
            Local::now().timestamp()
        ));
        assert!(!should_run_periodic(
            &task("periodic", "abc", None),
            Local::now().timestamp()
        ));
        assert!(should_run_periodic(
            &task("periodic", "60", None),
            Local::now().timestamp()
        ));
    }

    #[test]
    fn calendar_tasks_only_run_once_per_day() {
        let now = Local::now();
        let today = now.date_naive().format("%Y-%m-%d");
        // 00:00 一定已经过了（除非刚好跨日边界，容忍 1 分钟误差）
        let past = format!("{today} 00:00");
        let t = task("datetime", &past, None);
        assert!(should_run_datetime(&t, now.timestamp()));

        let today_run = task("daily", "00:00", Some(now.timestamp()));
        assert!(!should_run_calendar(&today_run, "daily"));
        assert!(should_run_calendar(&task("daily", "00:00", None), "daily"));

        let invalid = task("daily", "not-a-time", None);
        assert!(!should_run_calendar(&invalid, "daily"));
    }

    #[test]
    fn datetime_uses_local_timezone() {
        let now = Local::now();
        let local_str = now.format("%Y-%m-%d %H:%M").to_string();
        let t = task("datetime", &local_str, None);
        // 用 UTC 判断时，东八区会误判为“未来”；本地时区应判定为已到期。
        assert!(should_run_datetime(&t, Local::now().timestamp()));
    }

    #[test]
    fn date_only_matches_today_and_runs_once() {
        let now = Local::now();
        let ymd = now.format("%Y-%m-%d").to_string();
        let md = now.format("%m-%d").to_string();

        assert!(should_run_date_only(
            &task("date", &ymd, None),
            now.timestamp()
        ));
        assert!(should_run_date_only(
            &task("date", &md, None),
            now.timestamp()
        ));
        // 当天已执行过
        assert!(!should_run_date_only(
            &task("date", &ymd, Some(now.timestamp())),
            now.timestamp()
        ));
        // 日期不匹配
        assert!(!should_run_date_only(
            &task("date", "1999-01-01", None),
            now.timestamp()
        ));
        // 空配置
        assert!(!should_run_date_only(
            &task("date", "", None),
            now.timestamp()
        ));
    }

    #[test]
    fn probe_url_falls_back_to_default() {
        assert_eq!(
            probe_url(&task("network", "", None)),
            "http://www.msftconnecttest.com/connecttest.txt"
        );
        assert_eq!(
            probe_url(&task("network", "http://a.com/x", None)),
            "http://a.com/x"
        );
    }
}
