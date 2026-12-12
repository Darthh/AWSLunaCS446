"use client";

import { useEffect, useRef, useState } from "react";
import {
  confirmCourseSignUp, finishCoursePasswordReset, passwordStrength, resendCourseCode,
  signInToCourse, signUpForCourse, startCoursePasswordReset,
} from "./courseSession.mjs";
import "./CourseAuthModal.css";

const CODE_LENGTH = 6;

const COPY = {
  signin: { title: "Welcome back", sub: "Sign in to your research desk.", submit: "Sign in" },
  signup: { title: "Create an account", sub: "Set up your research desk.", submit: "Create account" },
  verify: { title: "Verify your email", submit: "Verify and sign in" },
  reset: { title: "Reset your password", sub: "We'll email you a code to set a new password.", submit: "Send reset code" },
  newPassword: { title: "Choose a new password", submit: "Save and sign in" },
};

// The class build's sign in dialog, laid out like lunaterminal.com's: email and password against the Cognito user pool,
// an emailed code to verify a new account, and a password reset by code.
export default function CourseAuthModal({ mode: initialMode = "signin", onSignedIn, onClose }) {
  const dialog = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const strength = passwordStrength(password);
  const choosingPassword = mode === "signup" || mode === "newPassword";
  const askCode = mode === "verify" || mode === "newPassword";

  // No close() on cleanup: its close event would reach onClose. Unmounting removes the dialog anyway.
  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
  }, []);

  // Switch the dialog to another step and clear what was typed
  function go(next, message = "") {
    setMode(next);
    setError("");
    setNotice(message);
    setCode("");
    if (next !== "verify") setPassword("");
    setReveal(false);
  }

  // Runs the current step: sign in, sign up, verify the email code or reset the password
  async function submit(event) {
    event.preventDefault();
    if (choosingPassword && !strength.ok) return setError("Use at least 8 characters with a number and a symbol.");
    setBusy(true);
    setError("");
    try {
      if (mode === "signup") {
        await signUpForCourse(email, password);
        setMode("verify");
        setCode("");
        setNotice(`Enter the ${CODE_LENGTH}-digit code sent to ${email}.`);
        return;
      }
      if (mode === "reset") {
        await startCoursePasswordReset(email);
        return go("newPassword", `If ${email} has an account, a ${CODE_LENGTH}-digit code is on its way.`);
      }
      if (mode === "verify") await confirmCourseSignUp(email, code);
      if (mode === "newPassword") await finishCoursePasswordReset(email, code, password);
      onSignedIn(await signInToCourse(email, password));
    } catch (failure) {
      if (failure.type === "UserNotConfirmedException") {
        await resendCourseCode(email).catch(() => {});
        setMode("verify");
        setNotice(`Verify your email first: enter the ${CODE_LENGTH}-digit code sent to ${email}.`);
      } else {
        setError(failure.message);
      }
    } finally {
      setBusy(false);
    }
  }

  // Email a fresh verification code
  async function resend() {
    setError("");
    try {
      await resendCourseCode(email);
      setNotice(`A new code is on its way to ${email}.`);
    } catch (failure) {
      setError(failure.message);
    }
  }

  const copy = COPY[mode];
  return (
    <dialog
      ref={dialog}
      className="course-auth"
      aria-labelledby="courseAuthTitle"
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <button className="course-auth-close" type="button" aria-label="Close sign in" onClick={onClose}>×</button>
      <h2 id="courseAuthTitle">{copy.title}</h2>
      <p className="course-auth-sub" role="status">{notice || copy.sub}</p>

      <form className="course-auth-form" onSubmit={submit}>
        {(mode === "signin" || mode === "signup") && (
          <>
            <button
              className="course-auth-provider"
              type="button"
              disabled
              title="Google sign-in is not configured. Use email and password below."
            >
              <GoogleIcon />
              <span>Continue with Google</span>
            </button>
            <div className="course-auth-divider"><span>or</span></div>
          </>
        )}

        {(mode === "signin" || mode === "signup" || mode === "reset") && (
          <div className="course-auth-field">
            <label htmlFor="courseAuthEmail">Email</label>
            <input
              id="courseAuthEmail"
              type="email"
              autoComplete="username"
              maxLength={254}
              required
              autoFocus
              value={email}
              onChange={(event) => setEmail(event.target.value.trim())}
            />
          </div>
        )}

        {askCode && (
          <div className="course-auth-field">
            <label htmlFor="courseAuthCode">{mode === "verify" ? "Email verification code" : "Reset code"}</label>
            <div className="course-otp">
              <input
                id="courseAuthCode"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern={`\\d{${CODE_LENGTH}}`}
                maxLength={CODE_LENGTH}
                required
                autoFocus
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
              />
              <div className={code.length === CODE_LENGTH ? "course-otp-boxes full" : "course-otp-boxes"} aria-hidden="true">
                {Array.from({ length: CODE_LENGTH }, (_, i) => (
                  <i key={i} className={i === code.length ? "at" : undefined}>{code[i] ? <b>{code[i]}</b> : null}</i>
                ))}
              </div>
            </div>
          </div>
        )}

        {(mode === "signin" || choosingPassword) && (
          <div className="course-auth-field">
            <div className="course-auth-label-row">
              <label htmlFor="courseAuthPassword">{mode === "newPassword" ? "New password" : "Password"}</label>
              {mode === "signin" && (
                <button className="course-auth-forgot" type="button" onClick={() => go("reset")}>Forgot password?</button>
              )}
            </div>
            <div className="course-auth-password">
              <input
                id="courseAuthPassword"
                type={reveal ? "text" : "password"}
                autoComplete={choosingPassword ? "new-password" : "current-password"}
                maxLength={128}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                className="course-auth-reveal"
                type="button"
                aria-label={reveal ? "Hide password" : "Show password"}
                aria-pressed={reveal}
                onClick={() => setReveal((value) => !value)}
              >
                {reveal ? "Hide" : "Show"}
              </button>
            </div>
          </div>
        )}

        {choosingPassword && (
          <div className="course-pw-meter" data-score={strength.score} data-ok={strength.ok}>
            <div className="course-pw-bars" aria-hidden="true"><i /><i /><i /><i /></div>
            <p className="course-auth-note">
              <b role="status">{strength.label}</b>
              <span>8+ characters, a number and a symbol</span>
            </p>
          </div>
        )}

        {error && <p className="course-auth-error" role="alert">{error}</p>}
        <button className="course-auth-submit" type="submit" disabled={busy}>
          {busy ? "Please wait…" : copy.submit}
        </button>

        <p className="course-auth-switch">
          {mode === "signin" && <>New here? <button type="button" onClick={() => go("signup")}>Create an account</button></>}
          {mode === "signup" && <>Already have an account? <button type="button" onClick={() => go("signin")}>Sign in</button></>}
          {mode === "verify" && <>Need a new code? <button type="button" onClick={resend}>Send again</button></>}
          {(mode === "reset" || mode === "newPassword") && (
            <>Remembered it? <button type="button" onClick={() => go("signin")}>Back to sign in</button></>
          )}
        </p>
      </form>
    </dialog>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.06H2.18A10.97 10.97 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.07.56 4.21 1.64l3.16-3.16C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38z" />
    </svg>
  );
}
