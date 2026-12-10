import type { Metadata } from "next";
import { PwaRegister } from "@/components/pwa/PwaRegister";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Velora — AI-Powered Online Compiler",
    template: "%s | Velora",
  },
  description:
    "Write, compile, and run 20+ programming languages in your browser with instant diagnostics and sandboxed execution.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/brand/velora-app-icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/brand/velora-app-icon.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/brand/velora-app-icon.png",
  },
};

const themeInitScript = `
(function() {
  var valid = {
    "midnight-pro": 1,
    "paper-light": 1,
    "liquid-glass": 1,
    "aurora": 1,
    "synthwave-grid": 1,
    "nebula-drift": 1,
    "code-rain": 1,
    "retro-crt": 1,
    "sakura-pastel": 1,
    "high-contrast": 1
  };
  try {
    var saved = localStorage.getItem("velora-theme");
    document.documentElement.setAttribute(
      "data-theme",
      saved && valid[saved] ? saved : "midnight-pro"
    );
  } catch (e) {
    document.documentElement.setAttribute("data-theme", "midnight-pro");
  }
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="midnight-pro" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-bg text-text antialiased selection:bg-accent/25">
        <PwaRegister />
        {children}
      </body>
    </html>
  );
}
