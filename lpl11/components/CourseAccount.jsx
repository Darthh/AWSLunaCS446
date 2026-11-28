"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { clearCourseSession, restoreCourseSession, signInToCourse, signOutOfCourse } from "./courseSession.mjs";

const CourseAccountContext = createContext(null);

export function CourseAccountProvider({ children }) {
  const restoring = useRef(null);
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    restoring.current ??= restoreCourseSession();
    restoring.current.then((value) => {
      if (mounted) setSession(value);
    }).catch((failure) => {
      if (mounted) setError(failure.message);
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

  async function authenticate() {
    setError("");
    setPending(true);
    try {
      if (session) {
        setSession(null);
        await signOutOfCourse();
      } else {
        await signInToCourse();
      }
    } catch (failure) {
      setError(failure.message);
      setPending(false);
    }
  }

  return (
    <CourseAccountContext.Provider value={{ session, ready, pending, error, invalidate, authenticate }}>
      {children}
    </CourseAccountContext.Provider>
  );
}

export function useCourseAccount() {
  return useContext(CourseAccountContext);
}
