"use client";

import { useEffect, useRef, useState } from "react";
import { blankBrokenLogo, logoUrl } from "@/lib/companyLogo";
import WatchlistButton from "./WatchlistButton";
import { useLanguage } from "./LanguageProvider";

export default function SidebarSearch() {
  const [search, setSearch] = useState("");
  const [suggestions, setSuggestions] = useState([]);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [open, setOpen] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const searchRef = useRef(null);

  const { t } = useLanguage();

  // Debounced ticker autocomplete.
  useEffect(() => {
    const q = search.trim();
    if (!q || !open) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/stock-search?q=${encodeURIComponent(q)}`, { signal: request.signal })
        .then((res) => res.json())
        .then((json) => {
          if (!request.signal.aborted) setSuggestions(json.results ?? []);
        })
        .catch(() => {
          if (!request.signal.aborted) setSuggestions([]);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [search, open]);

  useEffect(() => {
    if (!open) return;
    function onClickAway(e) {
      if (searchRef.current && !searchRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickAway);
    return () => document.removeEventListener("mousedown", onClickAway);
  }, [open]);

  function openStock(ticker) {
    if (!ticker) return;
    window.open(`/stock/${encodeURIComponent(ticker)}`, "_blank", "noopener");
    setSearch("");
    setSuggestions([]);
    setOpen(false);
  }

  function submitSearch(e) {
    e.preventDefault();
    const pick = activeIdx >= 0 ? suggestions[activeIdx]?.symbol : null;
    openStock(pick ?? search.trim().toUpperCase());
  }

  function onSearchKeyDown(e) {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    }
  }

  return (
    <div className="tnav-stock-wrap" ref={searchRef}>
      <form className="tnav-stock" onSubmit={submitSearch} role="search">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M16.5 16.5 21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSuggestions([]);
            setActiveIdx(-1);
            setSaveError(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onSearchKeyDown}
          placeholder={t("Search stocks")}
          aria-label={t("Search stocks")}
          spellCheck={false}
        />
      </form>
      {open && suggestions.length > 0 && (
        <div className="tnav-stock-menu">
          {suggestions.map((s, i) => (
            <div className="tnav-stock-row" key={s.symbol} onMouseEnter={() => setActiveIdx(i)}>
              <button
                type="button"
                className={`tnav-stock-item${i === activeIdx ? " active" : ""}`}
                onClick={() => openStock(s.symbol)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="tnav-stock-logo" src={logoUrl(s.symbol, 48)} alt="" width="24" height="24" onError={blankBrokenLogo} />
                <span className="tnav-stock-label">
                  <span className="tnav-stock-symbol">{s.symbol}</span>
                  <span className="tnav-stock-name">{s.name}</span>
                  <span className="tnav-stock-exch">{s.exchange}</span>
                </span>
              </button>
              <WatchlistButton symbol={s.symbol} name={s.name} onError={setSaveError} />
            </div>
          ))}
          {saveError && <p className="tnav-stock-error">{saveError}</p>}
        </div>
      )}
    </div>
  );
}
