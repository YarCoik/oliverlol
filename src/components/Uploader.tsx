"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SETTINGS,
  errorStore,
  historyStore,
  settingsStore,
  type HistoryEntry,
  type Settings,
  type Theme,
} from "@/lib/client-store";
import {
  FileThumb,
  IconCheck,
  IconCopy,
  IconDownload,
  IconExternal,
  IconSettings,
  IconTrash,
  IconUpload,
  IconX,
  Modal,
  Switch,
  formatBytes,
} from "@/components/ui";

const MAX_SIZE = 100 * 1024 * 1024;

type Item = {
  key: string;
  name: string;
  size: number;
  progress: number;
  status: "uploading" | "done" | "error";
  error?: string;
  entry?: HistoryEntry;
};

type ServerFile = {
  id: string;
  name: string;
  ext: string;
  mime: string;
  size: number;
  deleteToken: string;
};

type ModalName = null | "settings" | "terms" | "errors" | "api";

const THEMES: { id: Theme; label: string; colors: [string, string, string] }[] = [
  { id: "light", label: "Светлая", colors: ["#f4f5f8", "#ffffff", "#6d4aff"] },
  { id: "dark", label: "Тёмная", colors: ["#0f1115", "#171a21", "#8b6dff"] },
  { id: "amoled", label: "AMOLED", colors: ["#000000", "#0a0a0a", "#8b6dff"] },
  {
    id: "catppuccin",
    label: "Catppuccin",
    colors: ["#1e1e2e", "#313244", "#cba6f7"],
  },
];

function uploadXhr(
  file: File,
  s: Settings,
  onProgress: (p: number) => void,
): Promise<ServerFile> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append("file", file, file.name);
    fd.append("shareName", s.shareName ? "1" : "0");
    fd.append("stripExif", s.stripExif ? "1" : "0");
    fd.append("longId", s.longId ? "1" : "0");
    fd.append("ext", s.appendExt ? "1" : "0");

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/upload");
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onerror = () => reject(new Error("Ошибка сети"));
    xhr.onabort = () => reject(new Error("Загрузка отменена"));
    xhr.onload = () => {
      const body = xhr.response as {
        success?: boolean;
        error?: string;
        files?: ServerFile[];
      } | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.success && body.files?.[0]) {
        resolve(body.files[0]);
      } else {
        reject(
          new Error(
            body?.error ??
              (xhr.status === 413
                ? "Файл слишком большой"
                : `Ошибка сервера (HTTP ${xhr.status})`),
          ),
        );
      }
    };
    xhr.send(fd);
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function linkOf(e: { id: string; ext: string }, s: Settings): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/${e.id}${s.appendExt && e.ext ? "." + e.ext : ""}`;
}

export default function Uploader() {
  const [settings, setSettings] = settingsStore.useStore();
  const [history] = historyStore.useStore();
  const [errors] = errorStore.useStore();

  const [items, setItems] = useState<Item[]>([]);
  const [modal, setModal] = useState<ModalName>(null);
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const inputRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef(settings);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
    document.documentElement.setAttribute("data-theme", settings.theme);
  }, [settings]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  const logError = useCallback((msg: string) => {
    errorStore.write([...errorStore.read(), { ts: Date.now(), msg }].slice(-50));
  }, []);

  const patch = useCallback((key: string, p: Partial<Item>) => {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...p } : it)));
  }, []);

  const addFiles = useCallback(
    (list: File[]) => {
      if (!list.length) return;
      const batch = list.length;
      for (const file of list) {
        const key = Math.random().toString(36).slice(2) + Date.now().toString(36);
        const base: Item = {
          key,
          name: file.name || "file",
          size: file.size,
          progress: 0,
          status: "uploading",
        };

        if (file.size === 0) {
          const msg = "Файл пустой";
          setItems((p) => [{ ...base, status: "error", error: msg }, ...p]);
          logError(`${base.name}: ${msg}`);
          continue;
        }
        if (file.size > MAX_SIZE) {
          const msg = "Превышен лимит 100 МиБ";
          setItems((p) => [{ ...base, status: "error", error: msg }, ...p]);
          logError(`${base.name}: ${msg}`);
          continue;
        }

        setItems((p) => [base, ...p]);
        const s = settingsRef.current;
        uploadXhr(file, s, (progress) => patch(key, { progress }))
          .then(async (res) => {
            const entry: HistoryEntry = {
              id: res.id,
              ext: res.ext,
              name: res.name,
              size: res.size,
              mime: res.mime,
              deleteToken: res.deleteToken,
              ts: Date.now(),
            };
            patch(key, { status: "done", progress: 100, entry });
            if (settingsRef.current.rememberHistory) {
              historyStore.write(
                [entry, ...historyStore.read().filter((h) => h.id !== entry.id)].slice(
                  0,
                  300,
                ),
              );
            }
            if (batch === 1) {
              const ok = await copyText(linkOf(entry, settingsRef.current));
              if (ok) showToast("Ссылка скопирована в буфер обмена");
            }
          })
          .catch((err: Error) => {
            patch(key, { status: "error", error: err.message });
            logError(`${base.name}: ${err.message}`);
          });
      }
    },
    [logError, patch, showToast],
  );

  // Вставка из буфера (Ctrl+V) и drag&drop по всей странице
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        e.preventDefault();
        addFiles(files);
      }
    };
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      addFiles(Array.from(e.dataTransfer?.files ?? []));
    };

    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [addFiles]);

  const copy = async (entry: HistoryEntry) => {
    const ok = await copyText(linkOf(entry, settings));
    showToast(ok ? "Ссылка скопирована" : "Не удалось скопировать");
  };

  const copyAll = async () => {
    const links = items
      .filter((i) => i.entry)
      .map((i) => linkOf(i.entry!, settings))
      .join("\n");
    if (!links) return;
    const ok = await copyText(links);
    showToast(ok ? "Все ссылки скопированы" : "Не удалось скопировать");
  };

  const removeRemote = async (entry: HistoryEntry) => {
    if (!window.confirm(`Удалить «${entry.name}» с сервера безвозвратно?`)) return;
    try {
      const r = await fetch(`/api/delete/${entry.id}`, {
        method: "DELETE",
        headers: { "x-delete-token": entry.deleteToken },
      });
      if (r.ok || r.status === 404) {
        historyStore.write(historyStore.read().filter((h) => h.id !== entry.id));
        setItems((p) => p.filter((i) => i.entry?.id !== entry.id));
        showToast("Файл удалён");
      } else {
        const b = (await r.json().catch(() => null)) as { error?: string } | null;
        const msg = b?.error ?? `HTTP ${r.status}`;
        logError(`Удаление ${entry.id}: ${msg}`);
        showToast(`Не удалось удалить: ${msg}`);
      }
    } catch {
      showToast("Ошибка сети при удалении");
    }
  };

  const forget = (entry: HistoryEntry) => {
    historyStore.write(historyStore.read().filter((h) => h.id !== entry.id));
  };

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) =>
    setSettings({ ...settings, [k]: v });

  const filteredHistory = history.filter((h) => {
    const q = query.trim().toLowerCase();
    return !q || h.name.toLowerCase().includes(q) || h.id.toLowerCase().includes(q);
  });

  const doneCount = items.filter((i) => i.entry).length;
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <div className="min-h-screen">
      {/* ------------------------------ Шапка ------------------------------ */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3">
          <a href="/" className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-lg font-black text-accent-fg">
              K
            </span>
            <span className="text-lg font-bold tracking-tight">каппа</span>
          </a>
          <nav className="flex items-center gap-1 text-sm">
            <button
              onClick={() => setModal("api")}
              className="rounded-lg px-3 py-1.5 text-muted transition hover:bg-card2 hover:text-fg"
            >
              API
            </button>
            <button
              onClick={() => setModal("errors")}
              className="relative rounded-lg px-3 py-1.5 text-muted transition hover:bg-card2 hover:text-fg"
            >
              Ошибки
              {errors.length > 0 && (
                <span className="ml-1.5 rounded-full bg-danger/20 px-1.5 py-0.5 text-[10px] font-semibold text-danger">
                  {errors.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setModal("terms")}
              className="hidden rounded-lg px-3 py-1.5 text-muted transition hover:bg-card2 hover:text-fg sm:block"
            >
              Условия
            </button>
            <button
              onClick={() => setModal("settings")}
              className="flex items-center gap-1.5 rounded-lg bg-card px-3 py-1.5 text-fg ring-1 ring-line transition hover:bg-card2"
            >
              <IconSettings width={16} height={16} />
              <span className="hidden sm:inline">Настройки</span>
            </button>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 pb-24">
        {/* ------------------------------ Hero ------------------------------ */}
        <section className="pt-10 pb-6 text-center sm:pt-14">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Загрузи файл — получи{" "}
            <span className="text-accent">прямую ссылку</span>
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm text-muted sm:text-base">
            Мемы, гифки и видео для Twitch, YouTube, Kick, Discord и Telegram.
            Без регистрации, без рекламы, до 100 МиБ.
          </p>
        </section>

        {/* ---------------------------- Дропзона ---------------------------- */}
        <section>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="group flex w-full flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-line bg-card px-6 py-14 text-center transition hover:border-accent hover:bg-card2 focus:outline-none focus-visible:border-accent"
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent/15 text-accent transition group-hover:scale-110">
              <IconUpload width={28} height={28} />
            </span>
            <span className="text-base font-semibold">
              Перетащи файлы сюда или нажми для выбора
            </span>
            <span className="text-sm text-muted">
              Можно вставить из буфера обмена —{" "}
              <kbd className="rounded border border-line bg-card2 px-1.5 py-0.5 font-mono text-xs">
                Ctrl
              </kbd>{" "}
              +{" "}
              <kbd className="rounded border border-line bg-card2 px-1.5 py-0.5 font-mono text-xs">
                V
              </kbd>{" "}
              в любом месте страницы
            </span>
          </button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />

          {/* Быстрые настройки */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <Chip
              active={settings.shareName}
              onClick={() => set("shareName", !settings.shareName)}
              title="Оригинальное имя файла будет использоваться при скачивании"
            >
              Показывать имя файла
            </Chip>
            <Chip
              active={settings.stripExif}
              onClick={() => set("stripExif", !settings.stripExif)}
              title="Удалить EXIF (геолокация, камера) из JPEG и PNG"
            >
              Удалять EXIF
            </Chip>
            <Chip
              active={settings.appendExt}
              onClick={() => set("appendExt", !settings.appendExt)}
              title="Добавлять расширение к ссылке (нужно для превью в Discord)"
            >
              Расширение в ссылке
            </Chip>
            <Chip
              active={settings.longId}
              onClick={() => set("longId", !settings.longId)}
              title="32 символа вместо 6 — ссылку невозможно угадать"
            >
              Длинный ID
            </Chip>
          </div>
        </section>

        {/* ------------------------ Текущие загрузки ------------------------ */}
        {items.length > 0 && (
          <section className="mt-8">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">
                Загрузки
              </h2>
              <div className="flex gap-3 text-xs">
                {doneCount > 1 && (
                  <button
                    onClick={copyAll}
                    className="text-accent hover:underline"
                  >
                    Копировать все ссылки
                  </button>
                )}
                <button
                  onClick={() =>
                    setItems((p) => p.filter((i) => i.status === "uploading"))
                  }
                  className="text-muted hover:text-fg"
                >
                  Очистить
                </button>
              </div>
            </div>
            <ul className="space-y-2.5">
              {items.map((it) => (
                <li
                  key={it.key}
                  className="pop-in rounded-xl border border-line bg-card p-3"
                >
                  {it.entry ? (
                    <EntryCard
                      entry={it.entry}
                      settings={settings}
                      onCopy={() => copy(it.entry!)}
                      onDelete={() => removeRemote(it.entry!)}
                    />
                  ) : (
                    <div className="flex items-center gap-3">
                      <FileThumb src="" mime="" ext={it.name.split(".").pop() ?? ""} show={false} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate text-sm font-medium">
                            {it.name}
                          </span>
                          <span className="shrink-0 text-xs text-muted">
                            {formatBytes(it.size)}
                          </span>
                        </div>
                        {it.status === "uploading" ? (
                          <>
                            <div className="mt-2 h-2 overflow-hidden rounded-full bg-card2">
                              <div
                                className="h-full rounded-full bg-accent transition-[width] duration-150"
                                style={{ width: `${it.progress}%` }}
                              />
                            </div>
                            <div className="mt-1 text-xs text-muted">
                              {it.progress < 100
                                ? `Загрузка… ${it.progress}%`
                                : "Обработка на сервере…"}
                            </div>
                          </>
                        ) : (
                          <div className="mt-1 flex items-center gap-1.5 text-sm text-danger">
                            <IconX width={14} height={14} />
                            {it.error}
                          </div>
                        )}
                      </div>
                      {it.status === "error" && (
                        <button
                          onClick={() =>
                            setItems((p) => p.filter((i) => i.key !== it.key))
                          }
                          className="rounded-lg p-2 text-muted hover:bg-card2 hover:text-fg"
                          aria-label="Убрать"
                        >
                          <IconX width={16} height={16} />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* ------------------------------ История ------------------------------ */}
        <section className="mt-10">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-wide text-muted uppercase">
              История загрузок{" "}
              <span className="font-normal normal-case">
                ({history.length}, хранится только в этом браузере)
              </span>
            </h2>
            {history.length > 0 && (
              <button
                onClick={() => {
                  if (window.confirm("Очистить историю? Файлы на сервере останутся.")) {
                    historyStore.write([]);
                  }
                }}
                className="text-xs text-muted hover:text-danger"
              >
                Очистить историю
              </button>
            )}
          </div>

          {history.length > 6 && (
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по имени или ID…"
              className="mb-3 w-full rounded-xl border border-line bg-card px-3.5 py-2 text-sm outline-none placeholder:text-muted focus:border-accent"
            />
          )}

          {!settings.rememberHistory && history.length === 0 ? (
            <Empty>
              История отключена в настройках. Включи «Запоминать историю
              загрузок», чтобы здесь появлялись твои файлы.
            </Empty>
          ) : history.length === 0 ? (
            <Empty>Пока пусто. Загруженные файлы появятся здесь.</Empty>
          ) : filteredHistory.length === 0 ? (
            <Empty>Ничего не найдено.</Empty>
          ) : (
            <ul className="space-y-2.5">
              {filteredHistory.map((h) => (
                <li
                  key={h.id}
                  className="rounded-xl border border-line bg-card p-3"
                >
                  <EntryCard
                    entry={h}
                    settings={settings}
                    showDate
                    onCopy={() => copy(h)}
                    onDelete={() => removeRemote(h)}
                    onForget={() => forget(h)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ----------------------------- Фичи ----------------------------- */}
        <section className="mt-14 grid gap-3 sm:grid-cols-3">
          {[
            ["⚡", "Быстро", "Загрузка в один клик, drag&drop и Ctrl+V. Ссылка копируется сама."],
            ["🔗", "Прямые ссылки", "Картинки, гифки, видео и аудио открываются сразу и красиво встраиваются в чаты."],
            ["🛡️", "Приватность", "Удаление EXIF, длинные ID, анонимно и без регистрации. Свой файл можно удалить."],
          ].map(([icon, title, text]) => (
            <div key={title} className="rounded-2xl border border-line bg-card p-4">
              <div className="text-2xl">{icon}</div>
              <div className="mt-2 font-semibold">{title}</div>
              <p className="mt-1 text-sm text-muted">{text}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-line py-6 text-center text-xs text-muted">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-4 gap-y-1 px-4">
          <span>Макс. размер файла: 100 МиБ</span>
          <button onClick={() => setModal("terms")} className="hover:text-fg hover:underline">
            Условия и конфиденциальность
          </button>
          <button onClick={() => setModal("api")} className="hover:text-fg hover:underline">
            API
          </button>
        </div>
      </footer>

      {/* --------------------------- Overlay drag --------------------------- */}
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-accent/20 backdrop-blur-sm">
          <div className="rounded-3xl border-4 border-dashed border-accent bg-bg/90 px-12 py-16 text-center">
            <IconUpload width={48} height={48} className="mx-auto text-accent" />
            <div className="mt-3 text-xl font-bold">Отпусти, чтобы загрузить</div>
          </div>
        </div>
      )}

      {/* ------------------------------ Toast ------------------------------ */}
      {toast && (
        <div className="pop-in fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-xl border border-line bg-card px-4 py-2.5 text-sm shadow-xl">
          <IconCheck width={16} height={16} className="text-ok" />
          {toast}
        </div>
      )}

      {/* ----------------------------- Модалки ----------------------------- */}
      {modal === "settings" && (
        <Modal title="Настройки" onClose={() => setModal(null)}>
          <div className="mb-4">
            <div className="mb-2 px-2 text-xs font-semibold tracking-wide text-muted uppercase">
              Тема
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => set("theme", t.id)}
                  className={`rounded-xl border p-2 text-left text-xs transition ${
                    settings.theme === t.id
                      ? "border-accent ring-1 ring-accent"
                      : "border-line hover:border-muted"
                  }`}
                >
                  <div className="mb-1.5 flex h-6 overflow-hidden rounded-md border border-line">
                    {t.colors.map((c) => (
                      <span key={c} className="flex-1" style={{ background: c }} />
                    ))}
                  </div>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          <Switch
            checked={settings.appendExt}
            onChange={(v) => set("appendExt", v)}
            label="Добавлять расширение к ссылке"
            hint="kappa.lol/abc123.png — Discord и многие чаты лучше показывают превью"
          />
          <Switch
            checked={settings.rememberHistory}
            onChange={(v) => set("rememberHistory", v)}
            label="Запоминать историю загрузок"
            hint="Хранится локально в браузере и нужна для удаления файлов"
          />
          <Switch
            checked={settings.shareName}
            onChange={(v) => set("shareName", v)}
            label="Сохранять оригинальное имя файла"
            hint="При скачивании файл получит исходное имя, а не случайный ID"
          />
          <Switch
            checked={settings.stripExif}
            onChange={(v) => set("stripExif", v)}
            label="Полностью удалять EXIF у изображений"
            hint="Геолокация, модель камеры и прочие метаданные JPEG/PNG"
          />
          <Switch
            checked={settings.showThumbs}
            onChange={(v) => set("showThumbs", v)}
            label="Показывать миниатюры файлов"
            hint="Отключи, чтобы экономить трафик"
          />
          <Switch
            checked={settings.longId}
            onChange={(v) => set("longId", v)}
            label="Генерировать длинный ID"
            hint="32 символа вместо 6: ссылку нельзя подобрать перебором"
          />

          <button
            onClick={() => setSettings(DEFAULT_SETTINGS)}
            className="mt-3 w-full rounded-xl border border-line px-3 py-2 text-sm text-muted transition hover:bg-card2 hover:text-fg"
          >
            Сбросить настройки
          </button>
        </Modal>
      )}

      {modal === "errors" && (
        <Modal title="Журнал ошибок" onClose={() => setModal(null)}>
          {errors.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              Ошибок нет — всё работает отлично 🎉
            </p>
          ) : (
            <>
              <ul className="space-y-1.5 font-mono text-xs">
                {[...errors].reverse().map((e, i) => (
                  <li key={i} className="rounded-lg bg-card2 px-3 py-2">
                    <span className="text-muted">
                      {new Date(e.ts).toLocaleString("ru-RU")}
                    </span>
                    <div className="mt-0.5 break-words text-danger">{e.msg}</div>
                  </li>
                ))}
              </ul>
              <button
                onClick={() => errorStore.write([])}
                className="mt-4 w-full rounded-xl border border-line px-3 py-2 text-sm text-muted transition hover:bg-card2 hover:text-fg"
              >
                Очистить журнал
              </button>
            </>
          )}
        </Modal>
      )}

      {modal === "api" && (
        <Modal title="API" onClose={() => setModal(null)} wide>
          <div className="space-y-4 text-sm">
            <p className="text-muted">
              Загрузка работает без ключей. Подходит для ShareX, curl и ботов.
              Максимум 100 МиБ на файл.
            </p>
            <Code title="Загрузка (JSON)">{`curl -F "file=@meme.png" ${origin}/api/upload`}</Code>
            <Code title="Только ссылка (текстом)">{`curl -F "file=@meme.png" "${origin}/api/upload?text=1"`}</Code>
            <Code title="Параметры формы (необязательно)">{`shareName=1   # отдавать оригинальное имя
stripExif=0   # не вырезать EXIF
longId=1      # длинный ID (32 символа)
ext=0         # ссылка без расширения`}</Code>
            <Code title="Ответ">{`{
  "success": true,
  "files": [{
    "id": "aB3dE9", "url": "${origin}/aB3dE9.png",
    "name": "meme.png", "size": 12345, "mime": "image/png",
    "deleteToken": "…", "deleteUrl": "${origin}/api/delete/aB3dE9?token=…"
  }]
}`}</Code>
            <Code title="Удаление">{`curl -X DELETE -H "x-delete-token: <token>" ${origin}/api/delete/<id>`}</Code>
            <Code title="Скачать как файл">{`${origin}/<id>.png?download`}</Code>
          </div>
        </Modal>
      )}

      {modal === "terms" && (
        <Modal title="Условия использования и конфиденциальность" onClose={() => setModal(null)} wide>
          <div className="space-y-3 text-sm leading-relaxed text-muted">
            <p className="font-semibold text-fg">Условия использования</p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Сервис не несёт ответственности за пользовательский контент — вся ответственность лежит на авторе загрузки.</li>
              <li>Запрещено загружать незаконные материалы, вредоносное ПО, контент, нарушающий авторские права, и материалы, эксплуатирующие детей.</li>
              <li>Администрация вправе просматривать, изменять и удалять любые файлы без предупреждения.</li>
              <li>Автоматизированное использование допустимо в разумных пределах (лимит запросов на IP).</li>
              <li>Доступ нарушителей может быть ограничен в любое время.</li>
              <li>Сервис предоставляется «как есть», без гарантий сохранности файлов.</li>
            </ol>
            <p className="pt-2 font-semibold text-fg">Конфиденциальность</p>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>Мы храним минимум данных: IP-адрес загрузившего и метаданные файла.</li>
              <li>Данные используются только для работы сервиса и борьбы со злоупотреблениями.</li>
              <li>Данные не передаются третьим лицам.</li>
              <li>История загрузок и настройки хранятся только в твоём браузере (localStorage).</li>
              <li>Свой файл можно удалить в любой момент через историю загрузок.</li>
            </ol>
            <p className="pt-2">Продолжая пользоваться сервисом, ты соглашаешься с этими условиями.</p>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------ Подкомпоненты ----------------------------- */

function Chip({
  active,
  onClick,
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 transition ${
        active
          ? "border-accent bg-accent/15 text-fg"
          : "border-line bg-card text-muted hover:text-fg"
      }`}
    >
      <span
        className={`flex h-3.5 w-3.5 items-center justify-center rounded-full ${
          active ? "bg-accent text-accent-fg" : "border border-line"
        }`}
      >
        {active && <IconCheck width={10} height={10} strokeWidth={3.5} />}
      </span>
      {children}
    </button>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">
      {children}
    </div>
  );
}

function Code({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">
        {title}
      </div>
      <pre className="overflow-x-auto rounded-xl border border-line bg-card2 p-3 font-mono text-xs leading-relaxed text-fg">
        {children}
      </pre>
    </div>
  );
}

function EntryCard({
  entry,
  settings,
  showDate,
  onCopy,
  onDelete,
  onForget,
}: {
  entry: HistoryEntry;
  settings: Settings;
  showDate?: boolean;
  onCopy: () => void;
  onDelete: () => void;
  onForget?: () => void;
}) {
  const link = linkOf(entry, settings);
  const path = `/${entry.id}${entry.ext ? "." + entry.ext : ""}`;
  return (
    <div className="flex items-center gap-3">
      <a href={link} target="_blank" rel="noreferrer">
        <FileThumb
          src={path}
          mime={entry.mime}
          ext={entry.ext}
          show={settings.showThumbs}
        />
      </a>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-sm font-medium" title={entry.name}>
            {entry.name}
          </span>
          <span className="shrink-0 text-xs text-muted">
            {formatBytes(entry.size)}
            {showDate && ` · ${new Date(entry.ts).toLocaleDateString("ru-RU")}`}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-1.5">
          <input
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded-lg border border-line bg-card2 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-accent"
          />
          <IconBtn title="Копировать ссылку" onClick={onCopy} accent>
            <IconCopy width={16} height={16} />
          </IconBtn>
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            title="Открыть"
            className="rounded-lg p-2 text-muted transition hover:bg-card2 hover:text-fg"
          >
            <IconExternal width={16} height={16} />
          </a>
          <a
            href={`${path}?download`}
            title="Скачать"
            className="hidden rounded-lg p-2 text-muted transition hover:bg-card2 hover:text-fg sm:block"
          >
            <IconDownload width={16} height={16} />
          </a>
          <IconBtn title="Удалить с сервера" onClick={onDelete} danger>
            <IconTrash width={16} height={16} />
          </IconBtn>
          {onForget && (
            <IconBtn title="Убрать из истории" onClick={onForget}>
              <IconX width={16} height={16} />
            </IconBtn>
          )}
        </div>
      </div>
    </div>
  );
}

function IconBtn({
  title,
  onClick,
  children,
  accent,
  danger,
}: {
  title: string;
  onClick: () => void;
  children: React.ReactNode;
  accent?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`rounded-lg p-2 transition ${
        accent
          ? "bg-accent text-accent-fg hover:opacity-90"
          : danger
            ? "text-muted hover:bg-danger/15 hover:text-danger"
            : "text-muted hover:bg-card2 hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}
