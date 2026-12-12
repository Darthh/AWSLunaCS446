"use client";

import { useEffect } from "react";
import { useCourseAccount } from "./CourseAccount";

// Stands in for a feature that needs an account. It explains what's behind the
// gate and opens the Cognito sign-in dialog, the one the sidebar's Login uses,
// since that is the account the AWS class build saves to.
//
// `autoPrompt` opens the dialog once on arrival - right for landing on
// /watchlist, where the whole page is the gated feature. Closing it leaves
// this panel, which can reopen it.
export default function AuthGate({ title, message, autoPrompt = false, compact = false }) {
  const { openAuth } = useCourseAccount();

  // The gate only mounts once the session has resolved to signed-out, so
  // opening on mount is the same thing as opening on arrival.
  useEffect(() => {
    if (autoPrompt) openAuth("signup");
  }, [autoPrompt, openAuth]);

  return (
    <div className={compact ? "auth-gate auth-gate-compact" : "auth-gate"}>
      <h2 className="auth-gate-title">{title}</h2>
      <p className="auth-gate-message">{message}</p>
      <div className="auth-gate-actions">
        <button type="button" className="auth-btn auth-btn-primary" onClick={() => openAuth("signup")}>
          Create account
        </button>
        <button type="button" className="auth-btn" onClick={() => openAuth("signin")}>
          Sign in
        </button>
      </div>
    </div>
  );
}
