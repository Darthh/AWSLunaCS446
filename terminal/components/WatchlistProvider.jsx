"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useCourseAccount } from "./CourseAccount";
import { fetchCourse } from "./courseSession.mjs";
import {
  DEFAULT_WATCHLIST_NAME,
  MAX_WATCHLISTS,
  MAX_WATCHLIST_ITEMS,
  isValidSymbol,
  normalizeListId,
  normalizeListName,
  normalizeName,
  normalizeShares,
  normalizeSymbol,
} from "@/lib/watchlist";

// One shared copy of the watchlist for the whole app: the ticker bar, the
// watchlist page and the watchlist stock map all read it, and a change in one
// has to show up in the others without a reload.
//
// An account has up to ten named watchlists. Everything here - `items`, the
// bar, the map, the add buttons across the site - is the active one, picked on
// the watchlist page and remembered per browser like the bar setting.
//
// The AWS class build signs in with Cognito, and every list (order, shares and
// names) is saved to the class API in DynamoDB. The first list is also the
// research page's watchlist.
// shortcut: each change saves every list at once, so two tabs editing at the same moment keep the later save; send per-list changes if that matters.
const TAPE_KEY = "watchlistTape";
const ACTIVE_KEY = "watchlistActive";

const WatchlistContext = createContext(null);
const EMPTY_ITEMS = [];
const DEFAULT_LISTS = [{ id: 0, name: DEFAULT_WATCHLIST_NAME, items: [] }];

function sanitize(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const items = [];
  for (const entry of list) {
    const symbol = normalizeSymbol(entry?.symbol);
    if (!isValidSymbol(symbol) || seen.has(symbol)) continue;
    seen.add(symbol);
    items.push({
      symbol,
      name: normalizeName(entry?.name),
      shares: normalizeShares(entry?.shares),
    });
    if (items.length >= MAX_WATCHLIST_ITEMS) break;
  }
  return items;
}

function sanitizeLists(raw) {
  const lists = (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    const id = normalizeListId(entry?.id);
    const name = normalizeListName(entry?.name);
    return id === null || !name ? [] : [{ id, name, items: sanitize(entry.items) }];
  });
  return lists[0]?.id === 0 ? lists : DEFAULT_LISTS;
}

export function WatchlistProvider({ children }) {
  const course = useCourseAccount();
  const token = course?.session?.token ?? null;
  const invalidate = course?.invalidate;
  const signedIn = Boolean(token);
  const authLoading = course ? !course.ready : false;
  const [activeList, setActiveList] = useState(0);
  const [snapshot, setSnapshot] = useState({ token: null, lists: DEFAULT_LISTS, loading: true, error: null });
  const [refresh, setRefresh] = useState(0);
  const pending = useRef(false);
  const [tapeEnabled, setTapeEnabled] = useState(false);
  const current = signedIn && snapshot.token === token;
  const allLists = current ? snapshot.lists : DEFAULT_LISTS;
  const active = allLists.find((list) => list.id === activeList) ?? allLists[0];
  const items = current ? active.items : EMPTY_ITEMS;
  const lists = useMemo(() => allLists.map(({ id, name }) => ({ id, name })), [allLists]);
  const loading = signedIn && (!current || snapshot.loading);
  const loadError = current ? snapshot.error : null;
  const retry = useCallback(() => setRefresh((value) => value + 1), []);

  // Read before the session resolves, so the first render already shows the
  // remembered list.
  useEffect(() => {
    try {
      // Browser storage is only available after hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setTapeEnabled(localStorage.getItem(TAPE_KEY) === "1");
      setActiveList(normalizeListId(localStorage.getItem(ACTIVE_KEY)) ?? 0);
    } catch {
      /* leave both at their defaults */
    }
  }, []);

  const selectList = useCallback((id) => {
    setActiveList(id);
    try {
      localStorage.setItem(ACTIVE_KEY, String(id));
    } catch {
      /* the choice still holds for this session */
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchCourse("watchlists", token)
      .then((data) => {
        if (!cancelled) setSnapshot({ token, lists: sanitizeLists(data.lists), loading: false, error: null });
      })
      .catch((failure) => {
        if (failure.status === 401) invalidate?.();
        if (!cancelled) setSnapshot((prev) => ({
          token, lists: prev.token === token ? prev.lists : DEFAULT_LISTS, loading: false,
          error: failure.message || "Couldn't reach the server. Please try again.",
        }));
      });
    return () => {
      cancelled = true;
    };
  }, [token, refresh, invalidate]);

  // Every change applies locally first so the UI responds immediately, and
  // rolls back if the server rejects it.
  const save = useCallback(
    async (next) => {
      if (!signedIn) return { error: "Create an account to save a watchlist." };
      if (loading || loadError) return { error: "Reload your watchlist before making changes." };
      if (pending.current) return { error: "Please wait for your previous watchlist change to save." };
      pending.current = true;
      const previous = snapshot.lists;
      const mine = (s) => s.token === token;
      setSnapshot((s) => (mine(s) ? { ...s, lists: next } : s));
      try {
        const data = await fetchCourse("watchlists", token, { method: "PUT", body: { lists: next } });
        setSnapshot((s) => (mine(s) ? { ...s, lists: sanitizeLists(data.lists) } : s));
        return {};
      } catch (failure) {
        setSnapshot((s) => (mine(s) ? { ...s, lists: previous } : s));
        if (failure.status === 401) invalidate?.();
        return { error: failure.message || "Couldn't reach the server. Please try again." };
      } finally {
        pending.current = false;
      }
    },
    [signedIn, loading, loadError, snapshot.lists, token, invalidate]
  );

  // A change to the active list's tickers.
  const saveItems = useCallback(
    (nextItems) => save(allLists.map((list) => (list.id === active.id ? { ...list, items: nextItems } : list))),
    [save, allLists, active.id]
  );

  const add = useCallback(
    (entry) => {
      const symbol = normalizeSymbol(entry?.symbol);
      if (!isValidSymbol(symbol)) {
        return Promise.resolve({ error: "That doesn't look like a ticker." });
      }
      if (items.some((i) => i.symbol === symbol)) {
        return Promise.resolve({ error: `${symbol} is already on this watchlist.` });
      }
      if (items.length >= MAX_WATCHLIST_ITEMS) {
        return Promise.resolve({
          error: `A watchlist holds up to ${MAX_WATCHLIST_ITEMS} tickers.`,
        });
      }
      return saveItems([...items, { symbol, name: normalizeName(entry?.name), shares: null }]);
    },
    [items, saveItems]
  );

  const remove = useCallback(
    (raw) => {
      const symbol = normalizeSymbol(raw);
      return saveItems(items.filter((i) => i.symbol !== symbol));
    },
    [items, saveItems]
  );

  // `symbols` is the whole list in its new order, as dragged.
  const reorder = useCallback(
    (symbols) => {
      const bySymbol = new Map(items.map((i) => [i.symbol, i]));
      const next = symbols.map((s) => bySymbol.get(s)).filter(Boolean);
      if (next.length !== items.length) return Promise.resolve({});
      return saveItems(next);
    },
    [items, saveItems]
  );

  // How many shares of one holding. Cleared back to "watched, not owned" by
  // passing nothing, which is what an emptied box sends.
  const setShares = useCallback(
    (raw, value) => {
      const symbol = normalizeSymbol(raw);
      const shares = normalizeShares(value);
      if (!items.some((i) => i.symbol === symbol)) return Promise.resolve({});
      return saveItems(items.map((i) => (i.symbol === symbol ? { ...i, shares } : i)));
    },
    [items, saveItems]
  );

  // Creating, renaming and deleting lists. The first free slot becomes the new list's id.
  const createList = useCallback(
    async (raw) => {
      const name = normalizeListName(raw);
      if (!name) return { error: "Give the watchlist a name." };
      const used = new Set(allLists.map((list) => list.id));
      const id = [...Array(MAX_WATCHLISTS).keys()].find((slot) => !used.has(slot));
      if (id === undefined) return { error: `You can keep up to ${MAX_WATCHLISTS} watchlists.` };
      const result = await save([...allLists, { id, name, items: [] }]);
      if (!result.error) selectList(id);
      return result;
    },
    [allLists, save, selectList]
  );

  const renameList = useCallback(
    (id, raw) => {
      const name = normalizeListName(raw);
      if (!name) return Promise.resolve({ error: "Give the watchlist a name." });
      return save(allLists.map((list) => (list.id === id ? { ...list, name } : list)));
    },
    [allLists, save]
  );

  const deleteList = useCallback(
    async (id) => {
      if (id === 0) return { error: "Your first watchlist can be renamed but not deleted." };
      const result = await save(allLists.filter((list) => list.id !== id));
      if (!result.error && id === activeList) selectList(0);
      return result;
    },
    [allLists, save, activeList, selectList]
  );

  const setTape = useCallback((next) => {
    setTapeEnabled(next);
    try {
      localStorage.setItem(TAPE_KEY, next ? "1" : "0");
    } catch {
      /* the bar still switches for this session */
    }
  }, []);

  const value = useMemo(
    () => ({
      items,
      loading: loading || authLoading,
      signedIn,
      authLoading,
      tapeEnabled,
      loadError,
      retry,
      add,
      remove,
      reorder,
      setShares,
      setTape,
      lists,
      activeList: active.id,
      selectList,
      createList,
      renameList,
      deleteList,
    }),
    [
      items,
      loading,
      authLoading,
      signedIn,
      tapeEnabled,
      loadError,
      retry,
      add,
      remove,
      reorder,
      setShares,
      setTape,
      lists,
      active.id,
      selectList,
      createList,
      renameList,
      deleteList,
    ]
  );

  return <WatchlistContext.Provider value={value}>{children}</WatchlistContext.Provider>;
}

export function useWatchlist() {
  const ctx = useContext(WatchlistContext);
  if (!ctx) throw new Error("useWatchlist must be used inside <WatchlistProvider>");
  return ctx;
}
