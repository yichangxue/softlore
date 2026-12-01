"use client";

/**
 * 存储位置设置：本地（浏览器 IndexedDB）还是服务器。
 *
 * 设计取舍：
 * - **不在这里做数据迁移**。切换只改「去哪读写」，本地和服务器各有一份数据；把本地内容搬到
 *   服务器是 M4 的事，现在就在弹窗里说清楚，避免用户以为切过去数据就跟过去了。
 * - 连接前先 `/healthz` 探活，把「地址填错」和「口令错」区分开报，少走弯路。
 */
import { useEffect, useState } from "react";
import { useLanguage } from "@/app/i18n";
import { getStorageMode, setStorageMode } from "@/lib/storage";
import {
  checkServerHealth,
  clearServerConfig,
  getServerConfig,
  loginToServer,
  logoutFromServer,
  registerOnServer,
  saveServerConfig,
} from "@/lib/storage/server-adapter";
import { downloadServerDataToLocal, uploadLocalDataToServer } from "@/function/data/migrate-storage";

interface StorageSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type Busy = "health" | "register" | "login" | "logout" | "upload" | "download" | null;

export default function StorageSettingsModal({ isOpen, onClose }: StorageSettingsModalProps) {
  const { t } = useLanguage();
  const [baseUrl, setBaseUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error" | "info"; text: string } | null>(null);
  const [mode, setMode] = useState<"local" | "server">("local");
  const [connectedUser, setConnectedUser] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const config = getServerConfig();
    setBaseUrl(config.baseUrl);
    setUsername(config.username);
    setConnectedUser(config.token ? config.username : "");
    setMode(getStorageMode());
    setMessage(null);
    setPassword("");
  }, [isOpen]);

  if (!isOpen) return null;

  const normalize = (value: string) => value.trim().replace(/\/+$/, "");

  // t() 不接受插值参数，这里手动替换占位符
  const connectedText = (who: string) => t("storage.connected").replace("{username}", who);

  const run = async (kind: Busy, action: () => Promise<void>) => {
    setBusy(kind);
    setMessage(null);
    try {
      await action();
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(null);
    }
  };

  const handleTest = () =>
    run("health", async () => {
      const url = normalize(baseUrl);
      if (!url) throw new Error(t("storage.needUrl"));
      const healthy = await checkServerHealth(url);
      setMessage(
        healthy
          ? { kind: "ok", text: t("storage.healthOk") }
          : { kind: "error", text: t("storage.healthFailed") },
      );
    });

  const handleAuth = (kind: "register" | "login") =>
    run(kind, async () => {
      const url = normalize(baseUrl);
      if (!url) throw new Error(t("storage.needUrl"));
      const result =
        kind === "register"
          ? await registerOnServer(url, username.trim(), password)
          : await loginToServer(url, username.trim(), password);

      saveServerConfig({ baseUrl: url, token: result.token, username: result.username });
      setConnectedUser(result.username);
      setPassword("");
      setMessage({ kind: "ok", text: connectedText(result.username) });
    });

  const handleLogout = () =>
    run("logout", async () => {
      const config = getServerConfig();
      if (config.baseUrl && config.token) await logoutFromServer(config.baseUrl, config.token);
      clearServerConfig();
      setConnectedUser("");
      if (mode === "server") {
        setStorageMode("local");
        setMode("local");
      }
      setMessage({ kind: "info", text: t("storage.disconnected") });
    });

  const handleModeChange = (next: "local" | "server") => {
    if (next === "server" && !connectedUser) {
      setMessage({ kind: "error", text: t("storage.connectFirst") });
      return;
    }
    setStorageMode(next);
    setMode(next);
    setMessage({ kind: "info", text: t("storage.reloadHint") });
  };

  // 迁移：只复制不删除，且有确认，避免误点把两边搞乱
  const runMigration = (direction: "upload" | "download") =>
    run(direction, async () => {
      const confirmText =
        direction === "upload" ? t("storage.migrateConfirmUpload") : t("storage.migrateConfirmDownload");
      if (!window.confirm(confirmText)) {
        setMessage({ kind: "info", text: t("common.cancel") });
        return;
      }

      const result =
        direction === "upload"
          ? await uploadLocalDataToServer()
          : await downloadServerDataToLocal();

      const done = t("storage.migrateDone")
        .replace("{collections}", String(result.collections.copied))
        .replace("{rows}", String(result.collections.rows))
        .replace("{blobs}", String(result.blobs.copied));

      setMessage(
        result.errors.length > 0
          ? { kind: "error", text: `${done} · ${t("storage.migratePartial").replace("{failed}", String(result.errors.length))}` }
          : { kind: "ok", text: done },
      );
    });

  const inputClass =
    "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] outline-none transition-colors focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]";

  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-[var(--overlay)] backdrop-blur-sm" onClick={onClose} />

      <div className="sl-panel relative z-10 w-full max-w-lg rounded-3xl border border-[var(--border)] p-5 shadow-[var(--shadow-lg)]">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-cinzel text-xl text-[var(--accent-strong)]">{t("storage.title")}</h2>
          <button onClick={onClose} className="text-[var(--text-soft)] hover:text-[var(--accent-strong)] transition-colors" aria-label={t("common.cancel")}>
            ✕
          </button>
        </div>

        {/* 当前存储位置 */}
        <div className="mb-4 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
          <div className="mb-2 text-sm text-[var(--text-muted)]">{t("storage.mode")}</div>
          <div className="flex gap-2">
            {(["local", "server"] as const).map((option) => (
              <button
                key={option}
                onClick={() => handleModeChange(option)}
                className={`flex-1 rounded-xl border px-3 py-2 text-sm transition-all duration-200 ${
                  mode === option
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-strong)] shadow-[var(--shadow-sm)]"
                    : "border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--border-accent)] hover:bg-[var(--surface)]"
                }`}
              >
                {option === "local" ? t("storage.modeLocal") : t("storage.modeServer")}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-soft)]">{t("storage.migrateHint")}</p>
        </div>

        {/* 连接表单 */}
        <label className="mb-1 block text-sm text-[var(--text-muted)]">{t("storage.serverUrl")}</label>
        <input
          className={inputClass}
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="http://127.0.0.1:8787"
          autoComplete="off"
        />

        <div className="mt-3 grid grid-cols-2 gap-2">
          <div>
            <label className="mb-1 block text-sm text-[var(--text-muted)]">{t("storage.username")}</label>
            <input
              className={inputClass}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm text-[var(--text-muted)]">{t("storage.password")}</label>
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
            />
          </div>
        </div>

        {connectedUser ? (
          <p className="mt-3 text-sm text-[var(--success)]">{connectedText(connectedUser)}</p>
        ) : null}

        {message ? (
          <p
            className={`mt-3 text-sm ${
              message.kind === "error"
                ? "text-[var(--danger)]"
                : message.kind === "ok"
                  ? "text-[var(--success)]"
                  : "text-[var(--text-muted)]"
            }`}
          >
            {message.text}
          </p>
        ) : null}

        <div className="mt-5 flex flex-wrap gap-2">
          <button
            onClick={handleTest}
            disabled={busy !== null}
            className="sl-btn disabled:opacity-50"
          >
            {busy === "health" ? t("common.loading") : t("storage.test")}
          </button>
          <button
            onClick={() => handleAuth("login")}
            disabled={busy !== null}
            className="sl-btn sl-btn-accent disabled:opacity-50"
          >
            {busy === "login" ? t("common.loading") : t("storage.login")}
          </button>
          <button
            onClick={() => handleAuth("register")}
            disabled={busy !== null}
            className="sl-btn disabled:opacity-50"
          >
            {busy === "register" ? t("common.loading") : t("storage.register")}
          </button>
          {connectedUser ? (
            <button
              onClick={handleLogout}
              disabled={busy !== null}
              className="sl-btn text-[var(--text-soft)] hover:text-[var(--danger)] hover:border-[var(--danger)] disabled:opacity-50"
            >
              {t("storage.logout")}
            </button>
          ) : null}
        </div>

        {connectedUser ? (
          <div className="mt-4 border-t border-[var(--border)] pt-3">
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => runMigration("upload")}
                disabled={busy !== null}
                className="sl-btn disabled:opacity-50"
              >
                {busy === "upload" ? t("storage.migrating") : t("storage.uploadToServer")}
              </button>
              <button
                onClick={() => runMigration("download")}
                disabled={busy !== null}
                className="sl-btn disabled:opacity-50"
              >
                {busy === "download" ? t("storage.migrating") : t("storage.downloadToLocal")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
