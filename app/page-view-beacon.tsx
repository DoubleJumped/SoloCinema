"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

// Sends one page view to /api/pv (see lib/pageviews.ts). "nv" marks this
// browser's first view of the day, kept in localStorage, never a cookie.
export function PageViewBeacon() {
  const pathname = usePathname();

  useEffect(() => {
    if (navigator.webdriver || !navigator.sendBeacon) return;
    let newVisitor = false;
    try {
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Regina" });
      newVisitor = localStorage.getItem("pv-day") !== today;
      localStorage.setItem("pv-day", today);
    } catch {
      // Storage blocked: still count the view, just not as a visitor.
    }
    const body = JSON.stringify({ path: pathname, ref: document.referrer, nv: newVisitor });
    navigator.sendBeacon("/api/pv", new Blob([body], { type: "text/plain" }));
  }, [pathname]);

  return null;
}
