"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useState } from "react";
import {
  BrandEmblemIcon,
  ChromeIcon,
  CloseIcon,
  EngineIcon,
  KeyModelIcon,
  LockIcon,
  MenuIcon,
  OverviewIcon,
  ProfileIcon,
  ProxyIcon,
  ScheduleIcon,
  TaskIcon,
  TemplateIcon,
} from "@/components/Icons";
import { NAV_ITEMS } from "@/lib/ui-helpers";

function renderNavIcon(href: string) {
  switch (href) {
    case "/":
      return <OverviewIcon className="nav-icon" />;
    case "/chromes":
      return <ChromeIcon className="nav-icon" />;
    case "/profiles":
      return <ProfileIcon className="nav-icon" />;
    case "/tasks":
      return <TaskIcon className="nav-icon" />;
    case "/schedules":
      return <ScheduleIcon className="nav-icon" />;
    case "/templates":
      return <TemplateIcon className="nav-icon" />;
    case "/models":
      return <KeyModelIcon className="nav-icon" />;
    case "/proxies":
      return <ProxyIcon className="nav-icon" />;
    case "/engines":
      return <EngineIcon className="nav-icon" />;
    default:
      return <OverviewIcon className="nav-icon" />;
  }
}

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/models" && pathname.startsWith("/ai-keys")) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() || "/";
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <div className="shell">
      <header className="mobile-topbar">
        <Link href="/" className="row" style={{ gap: 10 }}>
          <span className="brand-mark" style={{ width: 30, height: 30 }}>
            <BrandEmblemIcon width={17} height={17} />
          </span>
          <span>
            <span className="brand-title" style={{ display: "block", fontSize: 14 }}>
              AI Browser API
            </span>
          </span>
        </Link>
        <button
          type="button"
          className="btn secondary sm"
          aria-label={drawerOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((v) => !v)}
        >
          {drawerOpen ? <CloseIcon width={16} height={16} /> : <MenuIcon width={16} height={16} />}
          Menu
        </button>
      </header>

      <div
        className={`sidebar-backdrop ${drawerOpen ? "open" : ""}`}
        aria-hidden="true"
        onClick={() => setDrawerOpen(false)}
      />

      <aside className={`sidebar ${drawerOpen ? "open" : ""}`} aria-label="Console navigation">
        <Link href="/" className="sidebar-brand" onClick={() => setDrawerOpen(false)}>
          <span className="brand-mark">
            <BrandEmblemIcon width={19} height={19} />
          </span>
          <div>
            <div className="brand-title">AI Browser API</div>
            <div className="brand-sub">Control Plane v1</div>
          </div>
        </Link>

        <div className="nav-section-label">Operations</div>
        <nav className="nav-list" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const active = isRouteActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`nav-link ${active ? "active" : ""}`}
                onClick={() => setDrawerOpen(false)}
              >
                {renderNavIcon(item.href)}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <Link
            href="/login"
            aria-current={pathname === "/login" ? "page" : undefined}
            className={`nav-link ${pathname === "/login" ? "active" : ""}`}
            onClick={() => setDrawerOpen(false)}
          >
            <LockIcon className="nav-icon" />
            <span>Session / Login</span>
          </Link>
          <div
            style={{
              padding: "8px 12px",
              fontSize: 11,
              fontFamily: "var(--font-mono)",
              color: "var(--dim)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>BFF httpOnly</span>
            <span style={{ color: "var(--ok-text)" }}>● TLS/Isolated</span>
          </div>
        </div>
      </aside>

      <div className="main-wrap">
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
