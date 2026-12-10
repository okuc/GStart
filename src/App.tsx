import { useEffect, useRef, useState } from "react";
import MainWindow from "./components/layout/MainWindow";
import LockScreen from "./components/plugins/LockScreen";
import { useConfigStore } from "./stores/configStore";
import { useGroupStore } from "./stores/groupStore";
import { useShortcutStore } from "./stores/shortcutStore";
import { useHotkeyStore } from "./stores/hotkeyStore";
import { initSkin } from "./stores/skinStore";
import { invoke } from "@tauri-apps/api/core";

function App() {
  const { loadConfig } = useConfigStore();
  const { loadGroups, activeGroupId } = useGroupStore();
  const { loadShortcuts, loadViewMode } = useShortcutStore();
  const { loadHotkeys, registerAll, listenMouseHotkey, hotkeys, loaded: hotkeysLoaded } = useHotkeyStore();
  const [isLocked, setIsLocked] = useState(false);
  const [lockChecked, setLockChecked] = useState(false);

  useEffect(() => {
    loadConfig();
    loadGroups();
    loadHotkeys();
    loadViewMode();
    initSkin();

    // Check if lock password is set
    invoke<string | null>("get_config", { key: "lock_password" }).then((val) => {
      if (val) {
        setIsLocked(true);
      }
      setLockChecked(true);
    }).catch(() => setLockChecked(true));
  }, [loadConfig, loadGroups, loadHotkeys]);

  useEffect(() => {
    if (activeGroupId) {
      loadShortcuts(activeGroupId);
    }
  }, [activeGroupId, loadShortcuts]);

  // Register hotkeys after they're loaded
  const seededDefaultHotkey = useRef(false);
  useEffect(() => {
    // 鼠标热键监听只需注册一次，与热键条数无关。
    listenMouseHotkey();
    // 必须等热键真正读回来，否则会把"还没加载"误判成"没有热键"
    if (!hotkeysLoaded) return;
    if (hotkeys.length > 0) {
      registerAll();
    } else if (!seededDefaultHotkey.current) {
      // 只在首次启动、且用户从没建过任何热键时建默认项；
      // 用户主动删光热键后不应再自动加回来。
      seededDefaultHotkey.current = true;
      const { addHotkey } = useHotkeyStore.getState();
      addHotkey({
        name: "显示/隐藏窗口",
        keyCombination: "CommandOrControl+Alt+Z",
        actionType: "toggle_window",
        enabled: true,
        triggerType: "keyboard",
      });
    }
  }, [hotkeys.length, hotkeysLoaded, registerAll, listenMouseHotkey]);

  if (!lockChecked) return null;

  if (isLocked) {
    return <LockScreen onUnlock={() => setIsLocked(false)} />;
  }

  return <MainWindow />;
}

export default App;
