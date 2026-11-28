"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronIcon, NAV_LINKS } from "@/lib/navigation";
import { useLanguage } from "./LanguageProvider";
import { useDashboard } from "./DashboardProvider";
import { CHAT_HISTORY_EVENT, deleteChat, readChats, searchChats, syncChats, setChatAccount } from "@/lib/chatHistory";
import { useSession } from "next-auth/react";
import AuthButtons from "./AuthButtons";
import BrandMark from "./BrandMark";
import { useCourseAccount } from "./CourseAccount";
import SettingsMenu from "./SettingsMenu";
import SidebarSearch from "./SidebarSearch";

// A roof over a door: the overview every other page hangs off.
const HomeIcon = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true">
    <path
      d="M3.5 10.5 12 4l8.5 6.5V20a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
    />
    <path d="M9.5 21v-6h5v6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
  </svg>
);

const ChatIcon = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" />
    <path d="m10 14 9-9 2 2-9 9-3 1zM17 7l2 2" />
  </svg>
);

// Hugeicons Wallet 01, Stroke Rounded. MIT license in licenses/hugeicons.txt.
const AccountIcon = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 3H5C3.89543 3 3 3.89543 3 5C3 6.10457 3.89543 7 5 7H18C18 6.07003 18 5.60504 17.8978 5.22354C17.6204 4.18827 16.8117 3.37962 15.7765 3.10222C15.395 3 14.93 3 14 3Z" />
    <path d="M3 5V15C3 17.8284 3 19.2426 3.87868 20.1213C4.75736 21 6.17157 21 9 21H15C17.8284 21 19.2426 21 20.1213 20.1213C21 19.2426 21 17.8284 21 15V13C21 10.1716 21 8.75736 20.1213 7.87868C19.2426 7 17.8284 7 15 7H7" />
    <path d="M21 12H19C18.535 12 18.3025 12 18.1118 12.0511C17.5941 12.1898 17.1898 12.5941 17.0511 13.1118C17 13.3025 17 13.535 17 14C17 14.465 17 14.6975 17.0511 14.8882C17.1898 15.4059 17.5941 15.8102 18.1118 15.9489C18.3025 16 18.535 16 19 16H21" />
  </svg>
);

// Collapsed state and which sections are open both persist: a rail that forgets
// how you left it is a rail you re-arrange on every navigation.
const KEYS = { collapsed: "navCollapsed", open: "navOpenSections" };
const smallViewport = "(max-width: 800px)";

function subscribeToViewport(callback) {
  const query = window.matchMedia(smallViewport);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

const isSmallViewport = () => window.matchMedia(smallViewport).matches;
const isServerViewport = () => false;

// Sections start open. The rail exists so every destination is visible without
// asking - starting it closed would just rebuild the hover menus it replaced,
// one click deeper. What the reader collapses is remembered from then on.
function readPrefs() {
  const open = Object.fromEntries(
    NAV_LINKS.filter((l) => l.items).map((l) => [l.label, true])
  );
  try {
    const saved = JSON.parse(localStorage.getItem(KEYS.open) ?? "null");
    return {
      collapsed: localStorage.getItem(KEYS.collapsed) === "1",
      // Merged rather than replaced, so a section added after the reader last
      // set their preferences appears open instead of missing from the object
      // and rendering shut.
      open: saved ? { ...open, ...saved } : open,
    };
  } catch {
    return { collapsed: false, open };
  }
}


export default function TerminalNav({ appearance, onAppearanceChange }) {
  const { data: session, status: authStatus } = useSession();
  const course = useCourseAccount();
  const accountId = session?.user?.id;
  const pathname = usePathname();
  const { t } = useLanguage();
  // One state object, so restoring the saved preferences after hydration is a
  // single set rather than one per field. The server renders the defaults -
  // every section open, rail expanded - and localStorage is read in the effect
  // below, which is the only place it exists.
  const [prefs, setPrefs] = useState(() => ({
    collapsed: false,
    open: Object.fromEntries(
      NAV_LINKS.filter((l) => l.items).map((l) => [l.label, true])
    ),
  }));
  const smallScreen = useSyncExternalStore(subscribeToViewport, isSmallViewport, isServerViewport);
  const [mobileOpen, setMobileOpen] = useState(false);
  const collapseButton = useRef(null);
  const { open } = prefs;
  const collapsed = smallScreen ? !mobileOpen : prefs.collapsed;
  const [allChats, setAllChats] = useState([]);
  const [chatQuery, setChatQuery] = useState("");
  const dashboard = useDashboard();
  const router = useRouter();
  // Set when a click could not add a panel because the dashboard is full. A
  // click that silently does nothing reads as a broken button.
  const [blocked, setBlocked] = useState(null);
  // The configurable widget dashboard lives at /dashboard; "/" is the
  // market overview, which has no widgets to toggle.
  const pathnameIsHome = pathname === "/dashboard";

  // A nav entry that maps to a dashboard widget toggles it rather than
  // navigating. Off the dashboard it navigates there first, because toggling a
  // panel you cannot see is a click that appears to do nothing.
  const onWidgetClick = useCallback(
    (event, id) => {
      event.preventDefault();
      if (smallScreen) setMobileOpen(false);
      if (!pathnameIsHome) {
        if (!dashboard.has(id)) dashboard.add(id);
        router.push("/dashboard");
        return;
      }
      if (!dashboard.toggle(id)) {
        setBlocked(id);
        window.setTimeout(() => setBlocked((cur) => (cur === id ? null : cur)), 2200);
      }
    },
    [dashboard, pathnameIsHome, router, smallScreen]
  );

  useEffect(() => {
    // set-state-in-effect is the point here, not an oversight: localStorage
    // only exists after hydration, and the first render has to match the
    // server's markup, so the saved preferences cannot be read any earlier.
    // Mount-only - re-running on pathname would slam shut a section the reader
    // had just opened by hand.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPrefs(readPrefs());
    setAllChats(readChats());
    const refreshChats = () => setAllChats(readChats());
    window.addEventListener(CHAT_HISTORY_EVENT, refreshChats);
    window.addEventListener("storage", refreshChats);
    // Signed-in visitors get their account's chats; a no-op otherwise.
    return () => {
      window.removeEventListener(CHAT_HISTORY_EVENT, refreshChats);
      window.removeEventListener("storage", refreshChats);
    };
  }, []);

  useEffect(() => {
    if (authStatus === "loading") return;
    setChatAccount(accountId);
    syncChats();
  }, [accountId, authStatus]);

  const toggleCollapsed = useCallback(() => {
    if (smallScreen) {
      setMobileOpen((value) => !value);
      return;
    }
    setPrefs((p) => {
      const collapsed = !p.collapsed;
      try {
        localStorage.setItem(KEYS.collapsed, collapsed ? "1" : "0");
      } catch {}
      return { ...p, collapsed };
    });
  }, [smallScreen]);

  function closeMobile() {
    setMobileOpen(false);
    collapseButton.current?.focus();
  }

  const toggleSection = useCallback((label) => {
    setPrefs((p) => {
      const open = { ...p.open, [label]: !p.open[label] };
      try {
        localStorage.setItem(KEYS.open, JSON.stringify(open));
      } catch {}
      return { ...p, open };
    });
  }, []);

  // A hash link points at a section of the dashboard. Which section is in view
  // is not something the router knows, so none of them is marked current.
  const isActive = (href) => !href.includes("#") && pathname === href;

  // Highlighted only when the panel is actually on the dashboard - and only on
  // the dashboard page, since that is the only place the dashboard exists.
  const onDashboard = (id) => pathnameIsHome && dashboard.has(id);
  const visibleChats = chatQuery.trim() ? searchChats(allChats, chatQuery) : allChats.slice(0, 5);

  const removeChat = useCallback((chat) => {
    if (!window.confirm(`Delete “${chat.title}”? This cannot be undone.`)) return;
    if (!deleteChat(chat.id)) return;
    if (pathname === `/dashboard/chat/${chat.id}`) {
      window.dispatchEvent(new Event("luna-new-chat"));
      router.replace("/dashboard/chat");
    }
  }, [pathname, router]);

  return (
    <>
      {smallScreen && mobileOpen && <button className="tnav-scrim" type="button" tabIndex={-1} aria-label="Close sidebar" onClick={closeMobile} />}
      <nav
        className="tnav"
        data-collapsed={collapsed}
        data-mobile-open={smallScreen && mobileOpen}
        aria-label={t("Main")}
        onKeyDown={(event) => {
          if (event.key === "Escape" && smallScreen && mobileOpen && !event.defaultPrevented && !event.target.closest(".settings-menu")) closeMobile();
        }}
      >
        <div className="tnav-head">
          <Link href="/dashboard/chat" className="tnav-brand" aria-label="Luna Terminal" onClick={() => setMobileOpen(false)}>
            <BrandMark size={24} />
            <span className="tnav-label">Luna Terminal</span>
          </Link>
          <button
            type="button"
            className="tnav-collapse"
            ref={collapseButton}
            onClick={toggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("Expand sidebar") : t("Collapse sidebar")}
            title={collapsed ? t("Expand sidebar") : t("Collapse sidebar")}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true">
              <path
                d="M4 6h16M4 12h16M4 18h16"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        <SidebarSearch />
        <div className="tnav-scroll" onClick={(event) => {
          if (smallScreen && event.target.closest("a[href]")) setMobileOpen(false);
        }}>
          {/* The dashboard is the first thing in the rail: it is the page every
              other destination here is a deeper cut of. */}
          <Link
            href="/dashboard"
            className={pathname === "/dashboard" ? "tnav-item top active" : "tnav-item top"}
            title={collapsed ? t("Home") : undefined}
          >
            <span className="tnav-icon">{HomeIcon}</span>
            <span className="tnav-label">{t("Home")}</span>
          </Link>

          <Link
            href="/dashboard/chat"
            className={pathname === "/dashboard/chat" ? "tnav-item top active" : "tnav-item top"}
            onClick={() => window.dispatchEvent(new Event("luna-new-chat"))}
            title={collapsed ? t("New chat") : undefined}
          >
            <span className="tnav-icon">{ChatIcon}</span>
            <span className="tnav-label">{t("New chat")}</span>
          </Link>
          {allChats.length > 0 && (
            <div className="tnav-recent" aria-label={t("Recent chats")}>
              <label className="tnav-chat-search">
                <span className="sr-only">{t("Search past chats")}</span>
                <input
                  type="search"
                  value={chatQuery}
                  onChange={(event) => setChatQuery(event.target.value)}
                  placeholder={t("Search past chats")}
                />
              </label>
              {visibleChats.map((chat) => (
                <div className="tnav-chat-row" key={chat.id}>
                  <Link href={`/dashboard/chat/${encodeURIComponent(chat.id)}`}
                    className={pathname === `/dashboard/chat/${chat.id}` ? "tnav-item active" : "tnav-item"}
                    title={collapsed ? chat.title : undefined}>
                    <span className="tnav-label">{chat.title}</span>
                  </Link>
                  <button type="button" className="tnav-chat-delete" onClick={() => removeChat(chat)} aria-label={`${t("Delete chat")}: ${chat.title}`} title={t("Delete chat")}>
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5m4-5v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </div>
              ))}
              {chatQuery.trim() && visibleChats.length === 0 && <p className="tnav-chat-empty">{t("No matching chats")}</p>}
            </div>
          )}

          {NAV_LINKS.map(({ href, label, icon, items, badge, widget }) =>
            items ? (
              <div className="tnav-section" key={label}>
                <button
                  type="button"
                  className="tnav-section-head"
                  onClick={() => toggleSection(label)}
                  aria-expanded={Boolean(open[label])}
                  title={collapsed ? t(label) : undefined}
                >
                  <span className="tnav-icon">{icon}</span>
                  <span className="tnav-label">{t(label)}</span>
                  <span className="tnav-chevron" data-open={open[label] ? "true" : "false"}>
                    {ChevronIcon}
                  </span>
                </button>
                {/* Kept mounted and hidden rather than unmounted, so collapsing a
                    section does not throw away the links' focus order. */}
                <div className="tnav-items" hidden={!open[label]}>
                  {items.map((item) =>
                    item.widget ? (
                      <button
                        key={item.href}
                        type="button"
                        className={onDashboard(item.widget) ? "tnav-item on" : "tnav-item"}
                        data-blocked={blocked === item.widget ? "true" : undefined}
                        onClick={(e) => onWidgetClick(e, item.widget)}
                        aria-pressed={onDashboard(item.widget)}
                        title={collapsed ? t(item.label) : undefined}
                      >
                        <span className="tnav-icon">{item.icon}</span>
                        <span className="tnav-label">{t(item.label)}</span>
                        {item.badge && <span className="tnav-badge">{item.badge}</span>}
                        {/* A dot rather than a tick: it marks the row without
                            moving the label, and reads at icon-only width too. */}
                        {onDashboard(item.widget) && <span className="tnav-dot" aria-hidden="true" />}
                        {blocked === item.widget && <span className="tnav-full">{t("full")}</span>}
                      </button>
                    ) : (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={isActive(item.href) ? "tnav-item active" : "tnav-item"}
                        title={collapsed ? t(item.label) : undefined}
                      >
                        <span className="tnav-icon">{item.icon}</span>
                        <span className="tnav-label">{t(item.label)}</span>
                        {item.badge && <span className="tnav-badge">{item.badge}</span>}
                      </Link>
                    )
                  )}
                </div>
              </div>
            ) : widget ? (
              <button
                key={href}
                type="button"
                className={onDashboard(widget) ? "tnav-item top on" : "tnav-item top"}
                data-blocked={blocked === widget ? "true" : undefined}
                onClick={(e) => onWidgetClick(e, widget)}
                aria-pressed={onDashboard(widget)}
                title={collapsed ? t(label) : undefined}
              >
                <span className="tnav-icon">{icon}</span>
                <span className="tnav-label">{t(label)}</span>
                {badge && <span className="tnav-badge">{badge}</span>}
                {onDashboard(widget) && <span className="tnav-dot" aria-hidden="true" />}
                {blocked === widget && <span className="tnav-full">{t("full")}</span>}
              </button>
            ) : (
              <Link
                key={href}
                href={href}
                className={isActive(href) ? "tnav-item top active" : "tnav-item top"}
                title={collapsed ? t(label) : undefined}
              >
                <span className="tnav-icon">{icon}</span>
                <span className="tnav-label">{t(label)}</span>
                {badge && <span className="tnav-badge">{badge}</span>}
              </Link>
            )
          )}
        </div>

        <div className="tnav-footer">
          <SettingsMenu appearance={appearance} onAppearanceChange={onAppearanceChange} />
          {session?.user && !course.session ? <AuthButtons /> : (
            <button
              className="tnav-item tnav-account"
              type="button"
              aria-label={course.session ? "Sign out" : "Login"}
              title={course.session ? "Sign out" : "Login"}
              disabled={!course.ready || course.pending}
              onClick={course.authenticate}
            >
              <span className="tnav-icon">{AccountIcon}</span>
              <span className="tnav-label">{course.session ? "Sign out" : "Login"}</span>
            </button>
          )}
          {course.error && <p className="tnav-account-error" role="status">{course.error}</p>}
        </div>
      </nav>
    </>
  );
}
