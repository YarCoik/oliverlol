import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "каппа — быстрый файлообменник для мемов и стримов",
  description:
    "Загружай картинки, гифки и видео до 100 МиБ без регистрации и получай прямую ссылку. Идеально для Twitch, YouTube, Kick, Discord и Telegram.",
  openGraph: {
    title: "каппа — быстрый файлообменник",
    description:
      "Перетащи файл, вставь из буфера (Ctrl+V) — и получи прямую ссылку.",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0f1115",
};

const themeScript = `(function(){try{var s=JSON.parse(localStorage.getItem('kappa:settings')||'{}');var t=s.theme;if(['light','dark','amoled','catppuccin'].indexOf(t)<0)t='dark';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="antialiased">{children}</body>
    </html>
  );
}
