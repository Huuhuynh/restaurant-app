import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SessionProvider } from "@/components/session-provider";
import { StoreSettingsProvider } from "@/components/store-settings-provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Him Lam Restaurants - ベトナム料理",
  description: "Him Lam Restaurants - ベトナム料理 · Đặt món, bếp và quản lý",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="vi"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        <StoreSettingsProvider>
          <SessionProvider>{children}</SessionProvider>
        </StoreSettingsProvider>
      </body>
    </html>
  );
}
