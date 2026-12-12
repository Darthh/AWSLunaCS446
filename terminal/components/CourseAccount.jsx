"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { clearCourseSession, restoreCourseSession } from "./courseSession.mjs";
import CourseAuthModal from "./CourseAuthModal";

const CourseAccountContext = createContext(null);

// Keeps track of who is logged in and shares it with every page in the app
export function CourseAccountProvider({ children }) {
  const restoring = useRef(null);
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [modal, setModal] = useState(null);

  // When the page first loads, bring back a saved login if there is one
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

  // Log the user out and tell them their session ran out
  const invalidate = useCallback(() => {
    clearCourseSession();
    setSession(null);
    setError("Your session expired. Sign in to continue.");
  }, []);

  // Log out automatically the moment the one hour token expires
  useEffect(() => {
    if (!session) return;
    const timer = setTimeout(invalidate, Math.max(0, session.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [session, invalidate]);

  // Login opens the sign in dialog. When signed in, the same button signs out.
  function authenticate() {
    setError("");
    if (!session) return setModal("signin");
    clearCourseSession();
    setSession(null);
  }

  // Save the new login and close the dialog
  function signedIn(value) {
    setSession(value);
    setModal(null);
  }

  return (
    <CourseAccountContext.Provider value={{ session, ready, error, invalidate, authenticate, openAuth: setModal }}>
      {children}
      {modal && <CourseAuthModal mode={modal} onSignedIn={signedIn} onClose={() => setModal(null)} />}
    </CourseAccountContext.Provider>
  );
}

// Lets any component read the current login
export function useCourseAccount() {
  return useContext(CourseAccountContext);
}
