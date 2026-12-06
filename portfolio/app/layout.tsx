import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import Nav from "./components/Nav";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Redaction 50 italic (MCKL, SIL OFL 1.1; see public/fonts/Redaction-50-LICENSE.txt): the titles
 * on the hover cards, /about and the case studies. Loaded here so it's preloaded with every page:
 * as a plain @font-face it only downloaded once its text first showed (on a hover, say), which
 * showed Georgia until it arrived. The fallback is sized to match it while it loads.
 */
const redaction50 = localFont({
  src: "../public/fonts/redaction-50-latin-400-italic.woff2",
  weight: "400",
  style: "italic",
  display: "swap",
  variable: "--font-redaction",
  adjustFontFallback: "Times New Roman",
});

export const metadata: Metadata = {
  title: "Portfolio | Hannah Shin",
  description: "Hannah Shin's Portfolio",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${redaction50.variable} h-full antialiased`}
    >
      <head>
        {/* Typekit (the archive's redaction-50): connect to its servers early, before its CSS. */}
        <link rel="preconnect" href="https://use.typekit.net" crossOrigin="" />
        <link rel="preconnect" href="https://p.typekit.net" crossOrigin="" />
        <link rel="stylesheet" href="https://use.typekit.net/hdq7wey.css" />
      </head>
      <body className="relative min-h-full flex flex-col" suppressHydrationWarning>
        <Nav />
        {children}
      </body>
    </html>
  );
}
