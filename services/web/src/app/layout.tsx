import Link from "next/link";
import type { ReactNode } from "react";
import { NAV_ITEMS } from "@/lib/ui-helpers";

export const metadata = {
  title: "AI Browser API Console",
  description: "Multi-Chrome isolation, noVNC takeover, and async AI automation console",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <style>{`
          :root {
            color-scheme: dark;
            --bg: #0b0f17;
            --panel: #131a26;
            --border: #243044;
            --text: #e6edf7;
            --muted: #93a4be;
            --accent: #3b82f6;
            --ok: #10b981;
            --warn: #f59e0b;
            --err: #ef4444;
          }
          * { box-sizing: border-box; }
          body {
            margin: 0;
            font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
            background: var(--bg);
            color: var(--text);
          }
          a { color: inherit; text-decoration: none; }
          .shell { display: flex; min-height: 100vh; }
          .sidebar {
            width: 230px;
            background: var(--panel);
            border-right: 1px solid var(--border);
            padding: 20px 16px;
            display: flex;
            flex-direction: column;
            gap: 8px;
          }
          .brand {
            font-weight: 700;
            font-size: 16px;
            margin-bottom: 16px;
            color: #fff;
            letter-spacing: 0.02em;
          }
          .nav-link {
            padding: 10px 12px;
            border-radius: 8px;
            color: var(--muted);
            font-size: 14px;
            display: block;
          }
          .nav-link:hover {
            background: rgba(59, 130, 246, 0.14);
            color: #fff;
          }
          .content {
            flex: 1;
            padding: 28px 32px;
            max-width: 1280px;
          }
          .card {
            background: var(--panel);
            border: 1px solid var(--border);
            border-radius: 10px;
            padding: 18px;
            margin-bottom: 16px;
          }
          .grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 16px;
          }
          .btn {
            background: var(--accent);
            color: #fff;
            border: none;
            border-radius: 6px;
            padding: 8px 14px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
          }
          .btn.secondary { background: #243044; }
          .btn.danger { background: var(--err); }
          .btn.warn { background: var(--warn); color: #111; }
          .btn:disabled { opacity: 0.5; cursor: not-allowed; }
          .input, .select, .textarea {
            width: 100%;
            background: #0b0f17;
            border: 1px solid var(--border);
            border-radius: 6px;
            color: var(--text);
            padding: 8px 10px;
            font-size: 13px;
          }
          .table { width: 100%; border-collapse: collapse; font-size: 13px; }
          .table th, .table td {
            text-align: left;
            padding: 10px 12px;
            border-bottom: 1px solid var(--border);
          }
          .badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 999px;
            font-size: 12px;
            font-weight: 600;
            background: #243044;
          }
          .badge.ok { background: rgba(16, 185, 129, 0.2); color: #34d399; }
          .badge.warn { background: rgba(245, 158, 11, 0.2); color: #fbbf24; }
          .badge.err { background: rgba(239, 68, 68, 0.2); color: #f87171; }
          .muted { color: var(--muted); font-size: 13px; }
          .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
        `}</style>
      </head>
      <body>
        <div className="shell">
          <aside className="sidebar">
            <div className="brand">AI Browser API</div>
            <nav aria-label="Main navigation">
              {NAV_ITEMS.map((item) => (
                <Link key={item.href} href={item.href} className="nav-link">
                  {item.label}
                </Link>
              ))}
              <Link href="/login" className="nav-link" style={{ marginTop: 16 }}>
                Session / Login
              </Link>
            </nav>
          </aside>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
