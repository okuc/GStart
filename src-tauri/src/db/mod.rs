use crate::models::group::Group;
use crate::models::hotkey::Hotkey;
use crate::models::shortcut::Shortcut;
use crate::models::tab::Tab;
use crate::models::task::ScheduledTask;
use rusqlite::{params, Connection, Result as SqlResult};
use serde_json::Value;
use std::path::Path;

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn open(path: &Path) -> SqlResult<Self> {
        let conn = Connection::open(path)?;
        // SQLite 默认不 enforcement 外键，必须显式开启，否则 ON DELETE CASCADE 不会生效。
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        let db = Database { conn };
        db.init_tables()?;
        Ok(db)
    }

    fn init_tables(&self) -> SqlResult<()> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS groups (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                group_type TEXT NOT NULL DEFAULT 'application',
                icon TEXT,
                sort_order INTEGER DEFAULT 0,
                is_expanded INTEGER DEFAULT 1,
                is_locked INTEGER DEFAULT 0,
                password TEXT,
                bg_color TEXT,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS shortcuts (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                target TEXT NOT NULL,
                icon_path TEXT,
                icon_cache TEXT,
                args TEXT,
                work_dir TEXT,
                run_type TEXT DEFAULT 'normal',
                shortcut_type TEXT NOT NULL DEFAULT 'application',
                group_id TEXT NOT NULL,
                sort_order INTEGER DEFAULT 0,
                use_count INTEGER DEFAULT 0,
                last_used INTEGER,
                created_at INTEGER NOT NULL,
                hotkey TEXT,
                note TEXT,
                login_mode TEXT,
                login_user TEXT,
                login_password TEXT,
                FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS hotkeys (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                key_combination TEXT NOT NULL DEFAULT '',
                action_type TEXT NOT NULL,
                action_target TEXT,
                enabled INTEGER DEFAULT 1
            );

            CREATE TABLE IF NOT EXISTS config (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS scheduled_tasks (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                task_type TEXT NOT NULL,
                target TEXT,
                trigger_type TEXT NOT NULL,
                trigger_config TEXT NOT NULL,
                enabled INTEGER DEFAULT 1,
                last_run INTEGER,
                created_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_shortcuts_group ON shortcuts(group_id);
            CREATE INDEX IF NOT EXISTS idx_shortcuts_name ON shortcuts(name);

            CREATE TABLE IF NOT EXISTS tabs (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                icon TEXT NOT NULL DEFAULT '',
                type TEXT NOT NULL UNIQUE,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            ",
        )?;

        // Seed default tabs if empty
        let tab_count: i32 = self
            .conn
            .query_row("SELECT COUNT(*) FROM tabs", [], |row| row.get(0))?;
        if tab_count == 0 {
            let defaults = [
                ("tab-apps", "软件", "📱", "application", 0),
                ("tab-folders", "文件夹", "📁", "folder", 1),
                ("tab-urls", "网址", "🌐", "url", 2),
                ("tab-contacts", "联系人", "👤", "contact", 3),
                ("tab-computer", "我的电脑", "💻", "computer", 4),
            ];
            for (id, name, icon, typ, order) in &defaults {
                let _ = self.conn.execute(
                    "INSERT OR IGNORE INTO tabs (id, name, icon, type, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![id, name, icon, typ, order],
                );
            }
        }

        // 迁移：为 hotkeys 表添加 trigger_type 列
        // NOTE: 使用 try-fail 方式检测列是否存在，这是 SQLite 迁移的常见模式。
        // SQLite 不支持 IF NOT EXISTS for ALTER TABLE，因此通过查询是否失败来判断。
        let has_trigger_type = self
            .conn
            .prepare("SELECT trigger_type FROM hotkeys LIMIT 1")
            .is_ok();
        if !has_trigger_type {
            let _ = self.conn.execute(
                "ALTER TABLE hotkeys ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'keyboard'",
                [],
            );
        }

        // 迁移：移除 key_combination 的 UNIQUE 约束（旧表可能有，新表没有）
        // SQLite 不支持 DROP CONSTRAINT，需要重建表
        let has_unique = self
            .conn
            .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='hotkeys'")
            .ok()
            .and_then(|mut stmt| {
                let mut rows = stmt.query_map([], |row| row.get::<_, String>(0)).ok()?;
                rows.next()?.ok()
            });
        if let Some(sql) = has_unique {
            if sql.contains("UNIQUE") {
                self.conn.execute_batch(
                    "
                    CREATE TABLE IF NOT EXISTS hotkeys_new (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        key_combination TEXT NOT NULL DEFAULT '',
                        action_type TEXT NOT NULL,
                        action_target TEXT,
                        enabled INTEGER DEFAULT 1,
                        trigger_type TEXT NOT NULL DEFAULT 'keyboard'
                    );
                    INSERT OR IGNORE INTO hotkeys_new SELECT * FROM hotkeys;
                    DROP TABLE hotkeys;
                    ALTER TABLE hotkeys_new RENAME TO hotkeys;
                    ",
                )?;
            }
        }

        // 通用列迁移：老版本库缺列时补齐，避免 SELECT 直接报 "no such column" 导致启动失败。
        for (column, ddl) in [
            ("icon_path", "TEXT"),
            ("icon_cache", "TEXT"),
            ("args", "TEXT"),
            ("work_dir", "TEXT"),
            ("run_type", "TEXT DEFAULT 'normal'"),
            ("shortcut_type", "TEXT NOT NULL DEFAULT 'application'"),
            ("sort_order", "INTEGER DEFAULT 0"),
            ("use_count", "INTEGER DEFAULT 0"),
            ("last_used", "INTEGER"),
            ("hotkey", "TEXT"),
            ("note", "TEXT"),
            ("login_mode", "TEXT"),
            ("login_user", "TEXT"),
            ("login_password", "TEXT"),
        ] {
            self.ensure_column("shortcuts", column, ddl);
        }
        for (column, ddl) in [
            ("group_type", "TEXT NOT NULL DEFAULT 'application'"),
            ("icon", "TEXT"),
            ("sort_order", "INTEGER DEFAULT 0"),
            ("is_expanded", "INTEGER DEFAULT 1"),
            ("is_locked", "INTEGER DEFAULT 0"),
            ("password", "TEXT"),
            ("bg_color", "TEXT"),
        ] {
            self.ensure_column("groups", column, ddl);
        }
        for (column, ddl) in [
            ("target", "TEXT"),
            ("trigger_config", "TEXT NOT NULL DEFAULT '{}'"),
            ("enabled", "INTEGER DEFAULT 1"),
            ("last_run", "INTEGER"),
        ] {
            self.ensure_column("scheduled_tasks", column, ddl);
        }

        Ok(())
    }

    /// 老库缺列时补列。SQLite 没有 ADD COLUMN IF NOT EXISTS，用探测查询判断。
    fn ensure_column(&self, table: &str, column: &str, ddl: &str) {
        let probe = format!("SELECT {column} FROM {table} LIMIT 1");
        if self.conn.prepare(&probe).is_ok() {
            return;
        }
        let _ = self.conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {column} {ddl}"),
            [],
        );
    }

    // ========== Groups ==========

    pub fn get_all_groups(&self) -> SqlResult<Vec<Group>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, group_type, icon, sort_order, is_expanded, is_locked, password, bg_color, created_at FROM groups ORDER BY sort_order"
        )?;
        let groups = stmt
            .query_map([], |row| {
                Ok(Group {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    group_type: row.get(2)?,
                    icon: row.get(3)?,
                    sort_order: row.get(4)?,
                    is_expanded: row.get::<_, i32>(5)? != 0,
                    is_locked: row.get::<_, i32>(6)? != 0,
                    password: row.get(7)?,
                    bg_color: row.get(8)?,
                    created_at: row.get(9)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(groups)
    }

    pub fn insert_group(&self, group: &Group) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO groups (id, name, group_type, icon, sort_order, is_expanded, is_locked, password, bg_color, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                group.id,
                group.name,
                group.group_type,
                group.icon,
                group.sort_order,
                group.is_expanded as i32,
                group.is_locked as i32,
                group.password,
                group.bg_color,
                group.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn update_group(&self, id: &str, group: &Group) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE groups SET name=?1, group_type=?2, icon=?3, sort_order=?4, is_expanded=?5, is_locked=?6, password=?7, bg_color=?8 WHERE id=?9",
            params![
                group.name,
                group.group_type,
                group.icon,
                group.sort_order,
                group.is_expanded as i32,
                group.is_locked as i32,
                group.password,
                group.bg_color,
                id,
            ],
        )?;
        Ok(())
    }

    pub fn delete_group(&self, id: &str) -> SqlResult<()> {
        let tx = self.conn.unchecked_transaction()?;
        tx.execute("DELETE FROM shortcuts WHERE group_id=?1", params![id])?;
        tx.execute("DELETE FROM groups WHERE id=?1", params![id])?;
        tx.commit()?;
        Ok(())
    }

    // ========== Shortcuts ==========

    pub fn get_shortcuts_by_group(&self, group_id: &str) -> SqlResult<Vec<Shortcut>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password FROM shortcuts WHERE group_id=?1 ORDER BY sort_order"
        )?;
        let shortcuts = stmt
            .query_map(params![group_id], |row| {
                Ok(Shortcut {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    target: row.get(2)?,
                    icon_path: row.get(3)?,
                    icon_cache: row.get(4)?,
                    args: row.get(5)?,
                    work_dir: row.get(6)?,
                    run_type: row.get(7)?,
                    shortcut_type: row.get(8)?,
                    group_id: row.get(9)?,
                    sort_order: row.get(10)?,
                    use_count: row.get::<_, u32>(11)?,
                    last_used: row.get(12)?,
                    created_at: row.get(13)?,
                    hotkey: row.get(14)?,
                    note: row.get(15)?,
                    login_mode: row.get(16)?,
                    login_user: row.get(17)?,
                    login_password: row.get(18)?,
                    has_password: row.get::<_, Option<String>>(18)?.map(|_| true),
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(shortcuts)
    }

    pub fn get_shortcut_by_id(&self, id: &str) -> SqlResult<Option<Shortcut>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password FROM shortcuts WHERE id=?1"
        )?;
        let mut rows = stmt.query_map(params![id], |row| {
            Ok(Shortcut {
                id: row.get(0)?,
                name: row.get(1)?,
                target: row.get(2)?,
                icon_path: row.get(3)?,
                icon_cache: row.get(4)?,
                args: row.get(5)?,
                work_dir: row.get(6)?,
                run_type: row.get(7)?,
                shortcut_type: row.get(8)?,
                group_id: row.get(9)?,
                sort_order: row.get(10)?,
                use_count: row.get::<_, u32>(11)?,
                last_used: row.get(12)?,
                created_at: row.get(13)?,
                hotkey: row.get(14)?,
                note: row.get(15)?,
                login_mode: row.get(16)?,
                login_user: row.get(17)?,
                login_password: row.get(18)?,
                has_password: row.get::<_, Option<String>>(18)?.map(|_| true),
            })
        })?;
        match rows.next() {
            Some(row) => Ok(Some(row?)),
            None => Ok(None),
        }
    }

    pub fn insert_shortcut(&self, shortcut: &Shortcut) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO shortcuts (id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
            params![
                shortcut.id,
                shortcut.name,
                shortcut.target,
                shortcut.icon_path,
                shortcut.icon_cache,
                shortcut.args,
                shortcut.work_dir,
                shortcut.run_type,
                shortcut.shortcut_type,
                shortcut.group_id,
                shortcut.sort_order,
                shortcut.use_count,
                shortcut.last_used,
                shortcut.created_at,
                shortcut.hotkey,
                shortcut.note,
                shortcut.login_mode,
                shortcut.login_user,
                shortcut.login_password,
            ],
        )?;
        Ok(())
    }

    /// 批量导入（外部数据迁移）：分组与快捷方式在同一个事务里提交。
    ///
    /// 之所以单独开一个方法而不是循环调用 `insert_*`：导入几百条时逐条提交既慢，
    /// 又会在中途失败时留下"导了一半"的脏数据。
    pub fn insert_import_batch(
        &mut self,
        tabs: &[crate::models::tab::Tab],
        groups: &[Group],
        shortcuts: &[Shortcut],
    ) -> SqlResult<()> {
        let tx = self.conn.transaction()?;
        if !tabs.is_empty() {
            let mut stmt = tx.prepare(
                "INSERT INTO tabs (id, name, icon, type, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
            )?;
            for t in tabs {
                stmt.execute(params![t.id, t.name, t.icon, t.r#type, t.sort_order])?;
            }
        }
        {
            let mut stmt = tx.prepare(
                "INSERT INTO groups (id, name, group_type, icon, sort_order, is_expanded, is_locked, password, bg_color, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            )?;
            for g in groups {
                stmt.execute(params![
                    g.id,
                    g.name,
                    g.group_type,
                    g.icon,
                    g.sort_order,
                    g.is_expanded as i32,
                    g.is_locked as i32,
                    g.password,
                    g.bg_color,
                    g.created_at,
                ])?;
            }
        }
        {
            let mut stmt = tx.prepare(
                "INSERT INTO shortcuts (id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)",
            )?;
            for s in shortcuts {
                stmt.execute(params![
                    s.id,
                    s.name,
                    s.target,
                    s.icon_path,
                    s.icon_cache,
                    s.args,
                    s.work_dir,
                    s.run_type,
                    s.shortcut_type,
                    s.group_id,
                    s.sort_order,
                    s.use_count,
                    s.last_used,
                    s.created_at,
                    s.hotkey,
                    s.note,
                    s.login_mode,
                    s.login_user,
                    s.login_password,
                ])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// 清除「从音速启动导入」产生的一切数据，返回删掉的分组数。
    ///
    /// 导入时所有记录都带 `vstart` 前缀的 id（`tab-/grp-/sc-vstart-<时间戳>`），
    /// 所以重复导入前可以整体替换，不会留下两份，也不会误删用户自己建的分组。
    pub fn delete_vstart_imports(&mut self) -> SqlResult<usize> {
        let tx = self.conn.transaction()?;
        tx.execute(
            "DELETE FROM shortcuts WHERE group_id LIKE 'grp-vstart-%'",
            [],
        )?;
        let groups = tx.execute("DELETE FROM groups WHERE id LIKE 'grp-vstart-%'", [])?;
        tx.execute("DELETE FROM tabs WHERE id LIKE 'tab-vstart-%'", [])?;
        tx.commit()?;
        Ok(groups)
    }

    pub fn update_shortcut(&self, id: &str, shortcut: &Shortcut) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE shortcuts SET name=?1, target=?2, icon_path=?3, icon_cache=?4, args=?5, work_dir=?6, run_type=?7, shortcut_type=?8, group_id=?9, sort_order=?10, hotkey=?11, note=?12, login_mode=?13, login_user=?14, login_password=?15 WHERE id=?16",
            params![
                shortcut.name,
                shortcut.target,
                shortcut.icon_path,
                shortcut.icon_cache,
                shortcut.args,
                shortcut.work_dir,
                shortcut.run_type,
                shortcut.shortcut_type,
                shortcut.group_id,
                shortcut.sort_order,
                shortcut.hotkey,
                shortcut.note,
                shortcut.login_mode,
                shortcut.login_user,
                shortcut.login_password,
                id,
            ],
        )?;
        Ok(())
    }

    /// 只更新图标缓存，不动用户其它字段（批量重提图标时用）。
    pub fn update_icon_cache(&self, id: &str, icon_cache: Option<&str>) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE shortcuts SET icon_cache=?1 WHERE id=?2",
            params![icon_cache, id],
        )?;
        Ok(())
    }

    pub fn delete_shortcut(&self, id: &str) -> SqlResult<()> {
        self.conn
            .execute("DELETE FROM shortcuts WHERE id=?1", params![id])?;
        Ok(())
    }

    pub fn increment_use_count(&self, id: &str) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE shortcuts SET use_count = use_count + 1, last_used = ?1 WHERE id = ?2",
            params![chrono::Utc::now().timestamp(), id],
        )?;
        Ok(())
    }

    pub fn search_shortcuts(&self, query: &str) -> SqlResult<Vec<Shortcut>> {
        let escaped = query.replace('%', "\\%").replace('_', "\\_");
        let pattern = format!("%{}%", escaped);
        let mut stmt = self.conn.prepare(
            "SELECT id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password FROM shortcuts WHERE name LIKE ?1 ESCAPE '\\' OR target LIKE ?1 ESCAPE '\\' ORDER BY use_count DESC"
        )?;
        let shortcuts = stmt
            .query_map(params![pattern], |row| {
                Ok(Shortcut {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    target: row.get(2)?,
                    icon_path: row.get(3)?,
                    icon_cache: row.get(4)?,
                    args: row.get(5)?,
                    work_dir: row.get(6)?,
                    run_type: row.get(7)?,
                    shortcut_type: row.get(8)?,
                    group_id: row.get(9)?,
                    sort_order: row.get(10)?,
                    use_count: row.get::<_, u32>(11)?,
                    last_used: row.get(12)?,
                    created_at: row.get(13)?,
                    hotkey: row.get(14)?,
                    note: row.get(15)?,
                    login_mode: row.get(16)?,
                    login_user: row.get(17)?,
                    login_password: row.get(18)?,
                    has_password: row.get::<_, Option<String>>(18)?.map(|_| true),
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(shortcuts)
    }

    pub fn get_all_shortcuts(&self) -> SqlResult<Vec<Shortcut>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, target, icon_path, icon_cache, args, work_dir, run_type, shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note, login_mode, login_user, login_password FROM shortcuts ORDER BY group_id, sort_order"
        )?;
        let shortcuts = stmt
            .query_map([], |row| {
                Ok(Shortcut {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    target: row.get(2)?,
                    icon_path: row.get(3)?,
                    icon_cache: row.get(4)?,
                    args: row.get(5)?,
                    work_dir: row.get(6)?,
                    run_type: row.get(7)?,
                    shortcut_type: row.get(8)?,
                    group_id: row.get(9)?,
                    sort_order: row.get(10)?,
                    use_count: row.get::<_, u32>(11)?,
                    last_used: row.get(12)?,
                    created_at: row.get(13)?,
                    hotkey: row.get(14)?,
                    note: row.get(15)?,
                    login_mode: row.get(16)?,
                    login_user: row.get(17)?,
                    login_password: row.get(18)?,
                    has_password: row.get::<_, Option<String>>(18)?.map(|_| true),
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(shortcuts)
    }

    // ========== Config ==========

    pub fn get_config(&self, key: &str) -> SqlResult<Option<String>> {
        let mut stmt = self.conn.prepare("SELECT value FROM config WHERE key=?1")?;
        let mut rows = stmt.query_map(params![key], |row| row.get::<_, String>(0))?;
        match rows.next() {
            Some(row) => Ok(Some(row?)),
            None => Ok(None),
        }
    }

    /// 一致性快照：VACUUM INTO 在连接打开时也能安全导出完整数据库。
    pub fn backup_to(&self, path: &std::path::Path) -> SqlResult<()> {
        let target = path.to_string_lossy().to_string();
        self.conn.execute("VACUUM INTO ?1", params![target])?;
        Ok(())
    }

    pub fn set_config(&self, key: &str, value: &str) -> SqlResult<()> {
        self.conn.execute(
            "INSERT OR REPLACE INTO config (key, value) VALUES (?1, ?2)",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn get_all_config_entries(&self) -> SqlResult<Vec<(String, String)>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key, value FROM config ORDER BY key")?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        rows.collect()
    }

    /// 全量导入备份。所有写入放在一个事务内：任何一条数据非法都会整体回滚，
    /// 避免出现“导入了一半”的破损配置。
    pub fn import_all(&self, data: &Value) -> SqlResult<usize> {
        let groups: Vec<Group> = serde_json::from_value(
            data.get("groups")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![])),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
        let shortcuts: Vec<Shortcut> = serde_json::from_value(
            data.get("shortcuts")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![])),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
        let hotkeys: Vec<Hotkey> = serde_json::from_value(
            data.get("hotkeys")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![])),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tasks: Vec<ScheduledTask> = serde_json::from_value(
            data.get("tasks")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![])),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tabs: Vec<Tab> = serde_json::from_value(
            data.get("tabs")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![])),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;
        let config: std::collections::BTreeMap<String, String> = serde_json::from_value(
            data.get("config")
                .cloned()
                .unwrap_or_else(|| Value::Object(Default::default())),
        )
        .map_err(|_| rusqlite::Error::InvalidQuery)?;

        let tx = self.conn.unchecked_transaction()?;
        // 顺序很重要：先删依赖表，再删主表。
        tx.execute_batch(
            "DELETE FROM shortcuts; DELETE FROM groups; DELETE FROM hotkeys;
             DELETE FROM scheduled_tasks; DELETE FROM tabs; DELETE FROM config;",
        )?;
        for group in &groups {
            tx.execute(
                "INSERT INTO groups (id, name, group_type, icon, sort_order, is_expanded, is_locked, password, created_at)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![group.id, group.name, group.group_type, group.icon, group.sort_order,
                        group.is_expanded as i32, group.is_locked as i32, group.password, group.created_at],
            )?;
        }
        for shortcut in &shortcuts {
            tx.execute(
                "INSERT INTO shortcuts (id, name, target, icon_path, icon_cache, args, work_dir, run_type,
                 shortcut_type, group_id, sort_order, use_count, last_used, created_at, hotkey, note,
                 login_mode, login_user, login_password)
                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19)",
                params![shortcut.id, shortcut.name, shortcut.target, shortcut.icon_path, shortcut.icon_cache,
                        shortcut.args, shortcut.work_dir, shortcut.run_type, shortcut.shortcut_type,
                        shortcut.group_id, shortcut.sort_order, shortcut.use_count, shortcut.last_used,
                        shortcut.created_at, shortcut.hotkey, shortcut.note,
                        shortcut.login_mode, shortcut.login_user, shortcut.login_password],
            )?;
        }
        for hotkey in &hotkeys {
            tx.execute(
                "INSERT INTO hotkeys (id, name, key_combination, action_type, action_target, enabled, trigger_type)
                 VALUES (?1,?2,?3,?4,?5,?6,?7)",
                params![hotkey.id, hotkey.name, hotkey.key_combination, hotkey.action_type,
                        hotkey.action_target, hotkey.enabled as i32, hotkey.trigger_type],
            )?;
        }
        for task in &tasks {
            tx.execute(
                "INSERT INTO scheduled_tasks (id, name, task_type, target, trigger_type, trigger_config,
                 enabled, last_run, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![task.id, task.name, task.task_type, task.target, task.trigger_type,
                        task.trigger_config, task.enabled as i32, task.last_run, task.created_at],
            )?;
        }
        for tab in &tabs {
            tx.execute(
                "INSERT INTO tabs (id, name, icon, type, sort_order) VALUES (?1,?2,?3,?4,?5)",
                params![tab.id, tab.name, tab.icon, tab.r#type, tab.sort_order],
            )?;
        }
        for (key, value) in &config {
            tx.execute(
                "INSERT INTO config (key, value) VALUES (?1, ?2)",
                params![key, value],
            )?;
        }
        tx.commit()?;
        Ok(groups.len() + shortcuts.len() + hotkeys.len() + tasks.len())
    }

    // ========== Hotkeys ==========

    pub fn get_all_hotkeys(&self) -> SqlResult<Vec<Hotkey>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, key_combination, action_type, action_target, enabled, trigger_type FROM hotkeys"
        )?;
        let hotkeys = stmt
            .query_map([], |row| {
                Ok(Hotkey {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    key_combination: row.get(2)?,
                    action_type: row.get(3)?,
                    action_target: row.get(4)?,
                    enabled: row.get::<_, i32>(5)? != 0,
                    trigger_type: row.get(6)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(hotkeys)
    }

    pub fn insert_hotkey(&self, hotkey: &Hotkey) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO hotkeys (id, name, key_combination, action_type, action_target, enabled, trigger_type) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![hotkey.id, hotkey.name, hotkey.key_combination, hotkey.action_type, hotkey.action_target, hotkey.enabled as i32, hotkey.trigger_type],
        )?;
        Ok(())
    }

    pub fn update_hotkey(&self, id: &str, hotkey: &Hotkey) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE hotkeys SET name=?1, key_combination=?2, action_type=?3, action_target=?4, enabled=?5, trigger_type=?6 WHERE id=?7",
            params![hotkey.name, hotkey.key_combination, hotkey.action_type, hotkey.action_target, hotkey.enabled as i32, hotkey.trigger_type, id],
        )?;
        Ok(())
    }

    pub fn delete_hotkey(&self, id: &str) -> SqlResult<()> {
        self.conn
            .execute("DELETE FROM hotkeys WHERE id=?1", params![id])?;
        Ok(())
    }

    // ========== Scheduled Tasks ==========

    pub fn get_all_tasks(&self) -> SqlResult<Vec<ScheduledTask>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, task_type, target, trigger_type, trigger_config, enabled, last_run, created_at FROM scheduled_tasks ORDER BY created_at"
        )?;
        let tasks = stmt
            .query_map([], |row| {
                Ok(ScheduledTask {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    task_type: row.get(2)?,
                    target: row.get(3)?,
                    trigger_type: row.get(4)?,
                    trigger_config: row.get(5)?,
                    enabled: row.get::<_, i32>(6)? != 0,
                    last_run: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(tasks)
    }

    pub fn insert_task(&self, task: &ScheduledTask) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO scheduled_tasks (id, name, task_type, target, trigger_type, trigger_config, enabled, last_run, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![task.id, task.name, task.task_type, task.target, task.trigger_type, task.trigger_config, task.enabled as i32, task.last_run, task.created_at],
        )?;
        Ok(())
    }

    pub fn update_task(&self, id: &str, task: &ScheduledTask) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE scheduled_tasks SET name=?1, task_type=?2, target=?3, trigger_type=?4, trigger_config=?5, enabled=?6 WHERE id=?7",
            params![task.name, task.task_type, task.target, task.trigger_type, task.trigger_config, task.enabled as i32, id],
        )?;
        Ok(())
    }

    pub fn delete_task(&self, id: &str) -> SqlResult<()> {
        self.conn
            .execute("DELETE FROM scheduled_tasks WHERE id=?1", params![id])?;
        Ok(())
    }

    pub fn mark_task_run(&self, id: &str) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE scheduled_tasks SET last_run=?1 WHERE id=?2",
            params![chrono::Utc::now().timestamp(), id],
        )?;
        Ok(())
    }

    // ========== Tabs ==========

    pub fn get_all_tabs(&self) -> SqlResult<Vec<Tab>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, icon, type, sort_order FROM tabs ORDER BY sort_order")?;
        let tabs = stmt
            .query_map([], |row| {
                Ok(Tab {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    icon: row.get(2)?,
                    r#type: row.get(3)?,
                    sort_order: row.get(4)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(tabs)
    }

    pub fn insert_tab(&self, tab: &Tab) -> SqlResult<()> {
        self.conn.execute(
            "INSERT INTO tabs (id, name, icon, type, sort_order) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![tab.id, tab.name, tab.icon, tab.r#type, tab.sort_order],
        )?;
        Ok(())
    }

    pub fn update_tab(&self, id: &str, tab: &Tab) -> SqlResult<()> {
        self.conn.execute(
            "UPDATE tabs SET name=?1, icon=?2, type=?3, sort_order=?4 WHERE id=?5",
            params![tab.name, tab.icon, tab.r#type, tab.sort_order, id],
        )?;
        Ok(())
    }

    pub fn delete_tab(&self, id: &str) -> SqlResult<()> {
        self.conn
            .execute("DELETE FROM tabs WHERE id=?1", params![id])?;
        Ok(())
    }

    #[cfg(test)]
    pub fn open_memory() -> SqlResult<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch("PRAGMA foreign_keys = ON;")?;
        let db = Database { conn };
        db.init_tables()?;
        Ok(db)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn test_db() -> Database {
        Database::open_memory().expect("Failed to create test db")
    }

    fn make_group(id: &str, name: &str) -> Group {
        Group {
            id: id.to_string(),
            name: name.to_string(),
            group_type: "application".to_string(),
            icon: None,
            sort_order: 0,
            is_expanded: true,
            is_locked: false,
            password: None,
            bg_color: None,
            created_at: 1000,
        }
    }

    fn make_shortcut(id: &str, name: &str, group_id: &str) -> Shortcut {
        Shortcut {
            id: id.to_string(),
            name: name.to_string(),
            target: format!("C:\\{}.exe", name),
            icon_path: None,
            icon_cache: None,
            args: None,
            work_dir: None,
            run_type: "normal".to_string(),
            shortcut_type: "application".to_string(),
            group_id: group_id.to_string(),
            sort_order: 0,
            use_count: 0,
            last_used: None,
            created_at: 1000,
            hotkey: None,
            note: None,
            login_mode: None,
            login_user: None,
            login_password: None,
            has_password: None,
        }
    }

    fn make_hotkey(id: &str, name: &str, key: &str) -> Hotkey {
        Hotkey {
            id: id.to_string(),
            name: name.to_string(),
            key_combination: key.to_string(),
            action_type: "toggle_window".to_string(),
            trigger_type: "keyboard".to_string(),
            action_target: None,
            enabled: true,
        }
    }

    fn make_task(id: &str, name: &str) -> ScheduledTask {
        ScheduledTask {
            id: id.to_string(),
            name: name.to_string(),
            task_type: "launch".to_string(),
            target: Some("C:\\test.exe".to_string()),
            trigger_type: "datetime".to_string(),
            trigger_config: "2025-01-01 08:00".to_string(),
            enabled: true,
            last_run: None,
            created_at: 1000,
        }
    }

    // ===== Group tests =====

    #[test]
    fn test_insert_and_get_groups() {
        let db = test_db();
        db.insert_group(&make_group("g1", "软件")).unwrap();
        db.insert_group(&make_group("g2", "网址")).unwrap();
        let groups = db.get_all_groups().unwrap();
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].name, "软件");
        assert_eq!(groups[1].name, "网址");
    }

    #[test]
    fn test_update_group() {
        let db = test_db();
        db.insert_group(&make_group("g1", "原名")).unwrap();
        let mut updated = make_group("g1", "新名");
        updated.sort_order = 5;
        db.update_group("g1", &updated).unwrap();
        let groups = db.get_all_groups().unwrap();
        assert_eq!(groups[0].name, "新名");
        assert_eq!(groups[0].sort_order, 5);
    }

    #[test]
    fn test_delete_group_cascades_shortcuts() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.delete_group("g1").unwrap();
        let groups = db.get_all_groups().unwrap();
        assert_eq!(groups.len(), 0);
        let shortcuts = db.get_shortcuts_by_group("g1").unwrap();
        assert_eq!(shortcuts.len(), 0);
    }

    // ===== Shortcut tests =====

    #[test]
    fn test_insert_and_get_shortcuts() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.insert_shortcut(&make_shortcut("s2", "Firefox", "g1"))
            .unwrap();
        let shortcuts = db.get_shortcuts_by_group("g1").unwrap();
        assert_eq!(shortcuts.len(), 2);
    }

    #[test]
    fn test_get_shortcut_by_id() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        let sc = db.get_shortcut_by_id("s1").unwrap();
        assert!(sc.is_some());
        assert_eq!(sc.unwrap().name, "Chrome");
    }

    #[test]
    fn test_get_shortcut_by_id_not_found() {
        let db = test_db();
        let sc = db.get_shortcut_by_id("nonexistent").unwrap();
        assert!(sc.is_none());
    }

    #[test]
    fn test_update_shortcut() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        let mut updated = make_shortcut("s1", "Chrome Updated", "g1");
        updated.target = "D:\\chrome.exe".to_string();
        db.update_shortcut("s1", &updated).unwrap();
        let sc = db.get_shortcut_by_id("s1").unwrap().unwrap();
        assert_eq!(sc.name, "Chrome Updated");
        assert_eq!(sc.target, "D:\\chrome.exe");
    }

    #[test]
    fn test_delete_shortcut() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.delete_shortcut("s1").unwrap();
        let sc = db.get_shortcut_by_id("s1").unwrap();
        assert!(sc.is_none());
    }

    #[test]
    fn test_increment_use_count() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.increment_use_count("s1").unwrap();
        db.increment_use_count("s1").unwrap();
        let sc = db.get_shortcut_by_id("s1").unwrap().unwrap();
        assert_eq!(sc.use_count, 2);
        assert!(sc.last_used.is_some());
    }

    #[test]
    fn test_search_shortcuts() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.insert_shortcut(&make_shortcut("s2", "Firefox", "g1"))
            .unwrap();
        db.insert_shortcut(&make_shortcut("s3", "VS Code", "g1"))
            .unwrap();
        let results = db.search_shortcuts("Chrome").unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].name, "Chrome");
    }

    #[test]
    fn test_search_shortcuts_by_target() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Browser", "g1"))
            .unwrap();
        let results = db.search_shortcuts("Browser").unwrap();
        assert_eq!(results.len(), 1);
    }

    #[test]
    fn test_get_all_shortcuts() {
        let db = test_db();
        db.insert_group(&make_group("g1", "分组1")).unwrap();
        db.insert_group(&make_group("g2", "分组2")).unwrap();
        db.insert_shortcut(&make_shortcut("s1", "Chrome", "g1"))
            .unwrap();
        db.insert_shortcut(&make_shortcut("s2", "Firefox", "g2"))
            .unwrap();
        let all = db.get_all_shortcuts().unwrap();
        assert_eq!(all.len(), 2);
    }

    // ===== Config tests =====

    #[test]
    fn test_config_set_and_get() {
        let db = test_db();
        db.set_config("theme", "dark").unwrap();
        let val = db.get_config("theme").unwrap();
        assert_eq!(val, Some("dark".to_string()));
    }

    #[test]
    fn test_config_get_missing() {
        let db = test_db();
        let val = db.get_config("nonexistent").unwrap();
        assert_eq!(val, None);
    }

    #[test]
    fn test_config_upsert() {
        let db = test_db();
        db.set_config("key", "value1").unwrap();
        db.set_config("key", "value2").unwrap();
        let val = db.get_config("key").unwrap();
        assert_eq!(val, Some("value2".to_string()));
    }

    // ===== Hotkey tests =====

    #[test]
    fn test_insert_and_get_hotkeys() {
        let db = test_db();
        db.insert_hotkey(&make_hotkey("hk1", "显示/隐藏", "Ctrl+Alt+Z"))
            .unwrap();
        db.insert_hotkey(&make_hotkey("hk2", "启动Chrome", "Ctrl+Alt+C"))
            .unwrap();
        let hotkeys = db.get_all_hotkeys().unwrap();
        assert_eq!(hotkeys.len(), 2);
    }

    #[test]
    fn test_update_hotkey() {
        let db = test_db();
        db.insert_hotkey(&make_hotkey("hk1", "原名", "Ctrl+Alt+Z"))
            .unwrap();
        let mut updated = make_hotkey("hk1", "新名", "Ctrl+Alt+X");
        updated.enabled = false;
        db.update_hotkey("hk1", &updated).unwrap();
        let hotkeys = db.get_all_hotkeys().unwrap();
        assert_eq!(hotkeys[0].name, "新名");
        assert_eq!(hotkeys[0].key_combination, "Ctrl+Alt+X");
        assert!(!hotkeys[0].enabled);
    }

    #[test]
    fn test_delete_hotkey() {
        let db = test_db();
        db.insert_hotkey(&make_hotkey("hk1", "热键", "Ctrl+Alt+Z"))
            .unwrap();
        db.delete_hotkey("hk1").unwrap();
        let hotkeys = db.get_all_hotkeys().unwrap();
        assert_eq!(hotkeys.len(), 0);
    }

    // ===== Task tests =====

    #[test]
    fn test_insert_and_get_tasks() {
        let db = test_db();
        db.insert_task(&make_task("t1", "任务1")).unwrap();
        db.insert_task(&make_task("t2", "任务2")).unwrap();
        let tasks = db.get_all_tasks().unwrap();
        assert_eq!(tasks.len(), 2);
    }

    #[test]
    fn test_update_task() {
        let db = test_db();
        db.insert_task(&make_task("t1", "原名")).unwrap();
        let mut updated = make_task("t1", "新名");
        updated.enabled = false;
        db.update_task("t1", &updated).unwrap();
        let tasks = db.get_all_tasks().unwrap();
        assert_eq!(tasks[0].name, "新名");
        assert!(!tasks[0].enabled);
    }

    #[test]
    fn test_delete_task() {
        let db = test_db();
        db.insert_task(&make_task("t1", "任务")).unwrap();
        db.delete_task("t1").unwrap();
        let tasks = db.get_all_tasks().unwrap();
        assert_eq!(tasks.len(), 0);
    }

    #[test]
    fn test_import_all_replaces_data_and_rolls_back_on_error() {
        let db = test_db();
        db.insert_group(&make_group("g1", "旧分组")).unwrap();
        let backup = json!({
            "groups": [{ "id": "g2", "name": "新分组", "groupType": "application",
                         "sortOrder": 0, "isExpanded": true, "isLocked": false, "createdAt": 1 }],
            "shortcuts": [{ "id": "s2", "name": "Chrome", "target": "chrome.exe",
                            "runType": "normal", "shortcutType": "application", "groupId": "g2",
                            "createdAt": 1 }],
            "config": { "theme": "dark" }
        });
        let count = db.import_all(&backup).unwrap();
        assert_eq!(count, 2);
        assert_eq!(db.get_all_groups().unwrap()[0].name, "新分组");
        assert_eq!(db.get_shortcuts_by_group("g2").unwrap().len(), 1);
        assert_eq!(db.get_config("theme").unwrap().as_deref(), Some("dark"));

        // 非法数据必须整体回滚，不能留下半份配置。
        let invalid = json!({ "groups": [{ "id": "bad" }] });
        assert!(db.import_all(&invalid).is_err());
        assert_eq!(db.get_all_groups().unwrap()[0].name, "新分组");
    }

    #[test]
    fn test_mark_task_run() {
        let db = test_db();
        db.insert_task(&make_task("t1", "任务")).unwrap();
        db.mark_task_run("t1").unwrap();
        let tasks = db.get_all_tasks().unwrap();
        assert!(tasks[0].last_run.is_some());
    }

    #[test]
    fn migrates_legacy_shortcuts_table() {
        // 模拟 v1.0 的 shortcuts 表（没有 icon_cache/note/hotkey 等列）
        let dir = std::env::temp_dir().join(format!("gstart-migrate-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("legacy.db");
        let _ = std::fs::remove_file(&path);
        {
            let conn = rusqlite::Connection::open(&path).unwrap();
            conn.execute_batch(
                "CREATE TABLE shortcuts (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    target TEXT NOT NULL,
                    group_id TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                );",
            )
            .unwrap();
        }

        let db = Database::open(&path).expect("legacy db should be migrated");
        let shortcuts = db
            .get_shortcuts_by_group("missing")
            .expect("columns should exist");
        assert!(shortcuts.is_empty());

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn backup_to_creates_openable_copy() {
        let dir = std::env::temp_dir().join(format!("gstart-backup-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("snapshot.db");
        let _ = std::fs::remove_file(&path);

        let db = test_db();
        db.insert_group(&make_group("g1", "常用")).unwrap();
        db.backup_to(&path).expect("VACUUM INTO should succeed");

        let copy = Database::open(&path).expect("backup should be a valid database");
        assert_eq!(copy.get_all_groups().unwrap().len(), 1);

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir(&dir);
    }

    #[test]
    fn import_batch_writes_groups_and_shortcuts_together() {
        let mut db = test_db();
        let groups = vec![make_group("g-imp", "导入的分组")];
        let shortcuts = vec![
            make_shortcut("s-imp-1", "甲", "g-imp"),
            make_shortcut("s-imp-2", "乙", "g-imp"),
        ];
        db.insert_import_batch(&[], &groups, &shortcuts)
            .expect("批量导入应成功");

        assert_eq!(db.get_all_groups().unwrap().len(), 1);
        assert_eq!(db.get_shortcuts_by_group("g-imp").unwrap().len(), 2);
    }

    #[test]
    fn import_batch_rolls_back_when_a_row_fails() {
        let mut db = test_db();
        db.insert_group(&make_group("g-existing", "原有分组"))
            .unwrap();

        let groups = vec![make_group("g-new", "新分组")];
        // 第二条与第一条主键相同，必然失败
        let shortcuts = vec![
            make_shortcut("s-dup", "甲", "g-new"),
            make_shortcut("s-dup", "乙", "g-new"),
        ];
        assert!(
            db.insert_import_batch(&[], &groups, &shortcuts).is_err(),
            "重复主键应失败"
        );

        // 事务回滚：新分组不应残留，只剩原有的那个
        let names: Vec<String> = db
            .get_all_groups()
            .unwrap()
            .into_iter()
            .map(|g| g.name)
            .collect();
        assert_eq!(
            names,
            vec!["原有分组".to_string()],
            "失败后不应留下半套数据"
        );
    }

    /// 重复导入前清理：只删带 `vstart` 前缀的数据，用户自己的分组要留着。
    #[test]
    fn delete_vstart_imports_only_removes_imported_rows() {
        let mut db = test_db();
        db.insert_group(&make_group("grp-mine", "我自己的分组"))
            .unwrap();
        db.insert_group(&make_group("grp-vstart-1000-0", "常用功能"))
            .unwrap();
        db.insert_shortcut(&make_shortcut(
            "sc-vstart-1000-0",
            "记事本",
            "grp-vstart-1000-0",
        ))
        .unwrap();
        db.insert_shortcut(&make_shortcut("sc-mine", "我的", "grp-mine"))
            .unwrap();
        db.insert_tab(&crate::models::tab::Tab {
            id: "tab-vstart-1000-0".into(),
            name: "我的程序".into(),
            icon: "💻".into(),
            r#type: "我的程序".into(),
            sort_order: 9,
        })
        .unwrap();

        let removed = db.delete_vstart_imports().unwrap();

        assert_eq!(removed, 1, "应只删掉 1 个导入的分组");
        let groups: Vec<String> = db
            .get_all_groups()
            .unwrap()
            .into_iter()
            .map(|g| g.name)
            .collect();
        assert_eq!(groups, vec!["我自己的分组".to_string()]);
        assert_eq!(db.get_shortcuts_by_group("grp-mine").unwrap().len(), 1);
        assert!(
            db.get_all_tabs()
                .unwrap()
                .iter()
                .all(|t| !t.id.starts_with("tab-vstart-")),
            "导入的标签页也要清掉"
        );
    }
}
