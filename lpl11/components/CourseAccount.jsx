"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { clearCourseSession, restoreCourseSession } from "./courseSession.mjs";
import CourseAuthModal from "./CourseAuthModal";

const CourseAccountContext = createContext(null);

export function CourseAccountProvider({ children }) {
  const restoring = useRef(null);
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(null);

  useEffect(() => {
    let mounted = true;
    restoring.current ??= restoreCourseSession();
    restoring.current.then((value) => {
      if (mounted) setSession(value);
    }).finally(() => {
      if (mounted) setReady(true);
    });
    return () => { mounted = false; };
  }, []);

  const invalidate = useCallback(() => {
    clearCourseSession();
    setSession(null);
    setError("Your session expired. Sign in to continue.");
  }, []);

  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(invalidate, Math.max(0, session.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session, invalidate]);

  // Login opens the sign-in dialog; when signed in, the same button signs out.
  function authenticate() {
    setError("");
    if (!session) return setModal("signin");
    clearCourseSession();
    setSession(null);
  }

  function signedIn(value) {
    setSession(value);
    setModal(null);
  }

  return (
    <CourseAccountContext.Provider value={{ session, ready, error, invalidate, authenticate }}>
      {children}
      {modal && <CourseAuthModal mode={modal} onSignedIn={signedIn} onClose={() => setModal(null)} />}
    </CourseAccountContext.Provider>
  );
}

export function useCourseAccount() {
  return useContext(CourseAccountContext);
}
