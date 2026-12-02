import { Analytics } from "@vercel/analytics/next";
import { IBM_Plex_Mono, Oswald } from "next/font/google";
import "./globals.css";
import { PageViewBeacon } from "./page-view-beacon";

const oswald = Oswald({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-oswald"
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono"
});

export const metadata = {
  title: "SoloCinema",
  description: "Regina movie screenings sorted by inferred seat occupancy."
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${oswald.variable} ${plexMono.variable}`}>
      <body>
        {children}
        <Analytics />
        <PageViewBeacon />
      </body>
    </html>
  );
}
