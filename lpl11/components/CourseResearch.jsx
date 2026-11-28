"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { clearCourseSession, fetchCourse, restoreCourseSession, signInToCourse, signOutOfCourse } from "./courseSession.mjs";
import styles from "./CourseResearch.module.css";

const defaultQuestion = "Summarize the latest reported annual results and how they changed from the prior year.";
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

function Source({ children, href }) {
  return <a href={href} target="_blank" rel="noreferrer">{children} ↗</a>;
}

export default function CourseResearch() {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState([]);
  const [watchlist, setWatchlist] = useState([]);
  const [research, setResearch] = useState(null);
  const [question, setQuestion] = useState(defaultQuestion);
  const [answer, setAnswer] = useState(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const currentSearch = useRef(null);
  const restoring = useRef(null);

  const onError = useCallback((error) => {
    if (error.name === "AbortError") return;
    if (error.status === 401) {
      clearCourseSession();
      setSession(null);
      setMatches([]);
      setWatchlist([]);
      setResearch(null);
      setAnswer(null);
      setStatus("Your session expired. Sign in to continue.");
    } else {
      setStatus(error.message);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    restoring.current ??= restoreCourseSession();
    restoring.current.then((value) => {
      if (mounted) setSession(value);
    }).catch((error) => {
      if (mounted) onError(error);
    }).finally(() => {
      if (mounted) setReady(true);
    });
    return () => { mounted = false; };
  }, [onError]);

  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    fetchCourse("watchlist", session.token, { signal: controller.signal })
      .then(({ companies }) => setWatchlist(companies)).catch(onError);
    return () => controller.abort();
  }, [session, onError]);

  async function authenticate() {
    try {
      if (session) {
        setSession(null);
        setWatchlist([]);
        setResearch(null);
        setMatches([]);
        setAnswer(null);
        await signOutOfCourse();
      } else {
        await signInToCourse();
      }
    } catch (error) {
      onError(error);
    }
  }

  async function openCompany(company, signal) {
    setResearch(null);
    setAnswer(null);
    setQuestion(defaultQuestion);
    setStatus(`Loading ${company.symbol} filings…`);
    const value = await fetchCourse(`research/${company.symbol}`, session.token, { signal });
    setResearch(value);
    setStatus("");
  }

  async function search(event, company) {
    event?.preventDefault();
    currentSearch.current?.abort();
    const controller = new AbortController();
    currentSearch.current = controller;
    setBusy(true);
    try {
      if (company) {
        await openCompany(company, controller.signal);
      } else {
        setStatus("Searching…");
        const { companies } = await fetchCourse(`search?q=${encodeURIComponent(query.trim())}`, session.token, { signal: controller.signal });
        setMatches(companies);
        if (companies.length === 1) await openCompany(companies[0], controller.signal);
        else setStatus(companies.length ? "Select a company." : "No matching issuers in the class catalog.");
      }
    } catch (error) {
      onError(error);
    } finally {
      if (currentSearch.current === controller) setBusy(false);
    }
  }

  const company = research?.company;
  const saved = watchlist.some(({ symbol }) => symbol === company?.symbol);

  async function changeWatchlist(entry, add) {
    setBusy(true);
    try {
      await fetchCourse(`watchlist/${entry.symbol}`, session.token, { method: add ? "PUT" : "DELETE" });
      setWatchlist((rows) => {
        const other = rows.filter(({ symbol }) => symbol !== entry.symbol);
        return add ? [...other, entry].sort((a, b) => a.symbol.localeCompare(b.symbol)) : other;
      });
      setStatus(add ? `${entry.symbol} saved.` : `${entry.symbol} removed.`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  async function ask(event) {
    event.preventDefault();
    setAnswer(null);
    setBusy(true);
    setStatus("Checking the source filings…");
    try {
      setAnswer(await fetchCourse("ask", session.token, {
        method: "POST", body: { symbol: company.symbol, question },
      }));
      setStatus("");
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="watchlist-wrap">
      <div className="watchlist-head">
        <div>
          <h1 className="watchlist-title">Company filings</h1>
          <p className="watchlist-sub">Research reported fundamentals and recent SEC filings.</p>
        </div>
        <button className="watchlist-tape-btn" type="button" disabled={!ready || busy} onClick={authenticate}>
          {session ? "Sign out of filings" : "Sign in"}
        </button>
      </div>
      {status && <p className="watchlist-sub" role="status">{status}</p>}
      {!session && !status && <p className="watchlist-sub">{ready ? "Sign in to search issuers, save a watchlist, and ask Luna." : "Checking sign-in…"}</p>}
      {session && (
        <div className={styles.workspace}>
          <section className="whatif-card">
            <div className="whatif-card-head"><h2>Find a company</h2></div>
            <form className={styles.row} onSubmit={search}>
              <input type="search" value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} placeholder="Ticker or company name" aria-label="Ticker or company name" />
              <button className="watchlist-tape-btn" disabled={busy}>Search</button>
            </form>
            {matches.length > 1 && <div className={styles.choices}>{matches.map((match) => (
              <button key={match.symbol} className="watchlist-tape-btn" onClick={() => search(null, match)} disabled={busy}>{match.symbol} · {match.name}</button>
            ))}</div>}
            {company && (
              <article className={styles.company}>
                <div className="whatif-card-head">
                  <h2>{company.name} <span>{company.symbol}</span></h2>
                  <button className="watchlist-tape-btn" disabled={busy} aria-pressed={saved} onClick={() => changeWatchlist(company, !saved)}>
                    {saved ? "Saved ✓" : "Save to watchlist"}
                  </button>
                </div>
                <h3>{research.metric}</h3>
                <ul className={styles.list}>{research.series.map((row) => (
                  <li key={row.end} className={styles.bar}>
                    <span title={row.end}>{row.end.slice(0, 4)}</span>
                    <progress value={row.amount} max={Math.max(1, ...research.series.map(({ amount }) => amount))} aria-label={`Fiscal ${row.end.slice(0, 4)}`} />
                    <Source href={row.url}>{money.format(row.amount)}</Source>
                  </li>
                ))}</ul>
                <h3>Recent filings</h3>
                <ul className={styles.list}>{research.filings.map((row) => (
                  <li key={row.url}><Source href={row.url}>{row.form} · {date.format(new Date(row.date))}</Source></li>
                ))}</ul>
              </article>
            )}
          </section>
          <div className={styles.side}>
            <section className="whatif-card">
              <div className="whatif-card-head"><h2>Watchlist</h2></div>
              {watchlist.length ? <ul className={styles.list}>{watchlist.map((entry) => (
                <li className={styles.row} key={entry.symbol}>
                  <button className="watchlist-tape-btn" onClick={() => search(null, entry)} disabled={busy}>{entry.symbol} · {entry.name}</button>
                  <button className="watchlist-tape-btn" aria-label={`Remove ${entry.symbol}`} disabled={busy} onClick={() => changeWatchlist(entry, false)}>Remove</button>
                </li>
              ))}</ul> : <p className="watchlist-sub">Your watchlist is empty.</p>}
            </section>
            <section className="whatif-card">
              <div className="whatif-card-head"><h2>Ask Luna</h2></div>
              {company ? (
                <form className={styles.form} onSubmit={ask}>
                  <textarea rows={3} aria-label={`Question about ${company.name}`} value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={400} required />
                  <button className="watchlist-tape-btn" disabled={busy || !question.trim()}>Ask Luna</button>
                </form>
              ) : <p className="watchlist-sub">Select a company to ask about its filings.</p>}
              {answer && <div className={styles.company}>
                <h3>{answer.model}</h3>
                <p className={styles.answer}>{answer.answer}</p>
                <ol>{answer.sources.map((source) => <li key={source.url}><Source href={source.url}>{source.label}</Source></li>)}</ol>
              </div>}
            </section>
          </div>
        </div>
      )}
    </main>
  );
}
