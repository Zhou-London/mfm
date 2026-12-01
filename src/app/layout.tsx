import type { Metadata } from "next";
import Script from "next/script";
import { AppShell } from "@/components/shell/AppShell";
import "./globals.css";

export const metadata: Metadata = {
  title: "MFM",
};

/** Follow the OS color scheme (HeroUI themes key off `.dark` / data-theme on <html>). */
const themeScript = `(function(){var m=window.matchMedia("(prefers-color-scheme: dark)");function a(){var d=m.matches,r=document.documentElement;r.classList.toggle("dark",d);r.classList.toggle("light",!d);r.setAttribute("data-theme",d?"dark":"light");}a();m.addEventListener("change",a);})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN" className="h-full antialiased" suppressHydrationWarning>
      <body className="h-full bg-background text-foreground">
        <Script id="mfm-theme" strategy="beforeInteractive">
          {themeScript}
        </Script>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
