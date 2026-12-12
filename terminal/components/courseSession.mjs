// The login lives in localStorage, so every tab shares it until the token expires
const sessionKey = "luna.cs446.terminal.session";
const apiRoot = "/api/cs446";

// Ask our own API which Cognito user pool and app client to use
async function config() {
  const response = await fetch(apiRoot, { cache: "no-store" });
  if (!response.ok) throw new Error("Cognito configuration is unavailable.");
  const { cognitoHost, clientId } = await response.json();
  // The hosted domain names the region: https://<prefix>.auth.<region>.amazoncognito.com
  return { clientId, region: new URL(cognitoHost).hostname.split(".")[2] };
}

// Friendly text for the Cognito errors people run into most
const MESSAGES = {
  NotAuthorizedException: "Incorrect email or password.",
  UserNotFoundException: "Incorrect email or password.",
  UsernameExistsException: "An account with this email already exists. Sign in instead.",
  CodeMismatchException: "That code is not right. Check the email and try again.",
  ExpiredCodeException: "That code has expired. Ask for a new one.",
  LimitExceededException: "Too many attempts. Wait a few minutes and try again.",
  TooManyRequestsException: "Too many attempts. Wait a few minutes and try again.",
  TooManyFailedAttemptsException: "Too many attempts. Wait a few minutes and try again.",
};

// Cognito's public user pool API. The app client has no secret, so the browser calls it directly.
async function cognito(action, body) {
  const { clientId, region } = await config();
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `AWSCognitoIdentityProviderService.${action}` },
    body: JSON.stringify({ ClientId: clientId, ...body }),
  });
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return payload;
  const type = String(payload.__type ?? "").split("#").pop();
  // InvalidPasswordException carries Cognito's own reason ("Password must have symbol characters").
  const error = new Error(MESSAGES[type] ?? (payload.message || "Sign-in is unavailable right now. Try again."));
  error.type = type;
  throw error;
}

// Read the saved login, or null if there is none or it is broken
function read() {
  try {
    return JSON.parse(localStorage.getItem(sessionKey) || "null");
  } catch {
    return null;
  }
}

// Bring back the saved login if it has not expired
export async function restoreCourseSession() {
  const previous = read();
  return previous?.expires > Date.now() ? previous : null;
}

// Log in with email and password. We only keep the access token because that is what the API checks
export async function signInToCourse(email, password) {
  const { AuthenticationResult: tokens } = await cognito("InitiateAuth", {
    AuthFlow: "USER_PASSWORD_AUTH",
    AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  if (!tokens?.AccessToken) throw new Error("Cognito could not complete sign-in.");
  const session = { token: tokens.AccessToken, expires: Date.now() + Number(tokens.ExpiresIn) * 1000 };
  localStorage.setItem(sessionKey, JSON.stringify(session));
  return session;
}

// Small helpers for sign up, email codes and password reset. Each one is a single Cognito call
export const signUpForCourse = (email, password) =>
  cognito("SignUp", { Username: email, Password: password, UserAttributes: [{ Name: "email", Value: email }] });
export const confirmCourseSignUp = (email, code) => cognito("ConfirmSignUp", { Username: email, ConfirmationCode: code });
export const resendCourseCode = (email) => cognito("ResendConfirmationCode", { Username: email });
export const startCoursePasswordReset = (email) => cognito("ForgotPassword", { Username: email });
export const finishCoursePasswordReset = (email, code, password) =>
  cognito("ConfirmForgotPassword", { Username: email, ConfirmationCode: code, Password: password });

// The same rule as the user pool (infra/template.yml): 8+ characters, a number and one of Cognito's symbols.
// The fourth bar is for a long or mixed case password, as on lunaterminal.com.
const SYMBOL = /[\^$*.[\]{}()?"!@#%&/\\,><':;|_~`=+-]/;
// Scores a password from 0 to 4 and says what it still needs
export function passwordStrength(password) {
  const has = [password.length >= 8, /\d/.test(password), SYMBOL.test(password),
    password.length >= 12 || (/\p{Ll}/u.test(password) && /\p{Lu}/u.test(password))];
  const ok = has[0] && has[1] && has[2];
  return {
    ok,
    score: password ? Math.max(1, has.filter(Boolean).length) : 0,
    label: !has[0] ? "Too short" : !has[1] ? "Add a number" : !has[2] ? "Add a symbol" : has[3] ? "Strong" : "Good",
  };
}

// Forget the saved login
export function clearCourseSession() {
  localStorage.removeItem(sessionKey);
}

// Calls the class API with the user's token and turns failures into errors the page can show
export async function fetchCourse(path, token, { method = "GET", body, signal } = {}) {
  const response = await fetch(`${apiRoot}/${path}`, {
    method, signal, cache: "no-store",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => ({}));
  if (response.ok) return payload;
  const error = new Error(payload.error || "The filings workspace could not complete that request.");
  // Keep the status so the page knows when the user has to log in again
  error.status = response.status;
  throw error;
}
