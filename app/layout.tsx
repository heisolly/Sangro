import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { Inter } from "next/font/google";
import "@fontsource/material-icons";
import "@fontsource-variable/parkinsans";
import { Providers } from "@/components/providers";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  axes: ["opsz"],
});
const rootStyle = { "--fluid-accent": "#6B97FF" } as CSSProperties;

export const metadata: Metadata = {
  title: "Sangro | Fresh from local growers",
  description: "Shop seasonal produce directly from local growers with Sangro.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} h-full antialiased`}
      style={rootStyle}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
