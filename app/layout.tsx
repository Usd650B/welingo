import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./global.css";
import Register from "./register";
import { ThemeProvider } from "../lib/theme";

const geistSans = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
  display: "swap",
});

const appUrl =
  process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "") || "http://localhost:3000";

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("wl-theme");var d=t==="dark"||((!t||t==="system")&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){}})();`;

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: "WeLingo · One conversation. Many languages.",
    template: "%s · WeLingo",
  },
  description:
    "Speak your language. Hear theirs in yours. Connect instantly with anyone through a simple QR code using your own smartphone and ordinary earphones.",
  applicationName: "WeLingo",
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    siteName: "WeLingo",
    title: "WeLingo · Different languages. No barriers.",
    description:
      "Speak your language. Hear theirs in yours. Connect instantly with anyone through a simple QR code.",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "WeLingo · Different languages. No barriers.",
    description:
      "Speak your language. Hear theirs in yours. Connect instantly with anyone through a simple QR code.",
  },
  icons: {
    icon: [
      { url: "/brand/favicon.svg", type: "image/svg+xml" },
      { url: "/brand/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/brand/apple-touch-icon.png", sizes: "180x180" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "WeLingo",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#212121" },
  ],
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-svh bg-[var(--bg-main)] text-[var(--text-primary)] antialiased selection:bg-[var(--brand-soft)] selection:text-[var(--brand-text)]">
        <ThemeProvider>
          {children}
          <Register />
        </ThemeProvider>
      </body>
    </html>
  );
}
