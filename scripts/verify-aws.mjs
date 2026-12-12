// End to end test of the live site. It creates two test users, checks every demo step,
// runs the cache benchmark and deletes the test users when it is done
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  AdminCreateUserCommand, AdminDeleteUserCommand, AdminInitiateAuthCommand, AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { benchmark } from "./benchmark.mjs";

// Read the site address, Cognito pool ID and client ID from the command line
const [site, UserPoolId, ClientId, outputDirectory = "docs/results", option] = process.argv.slice(2);
const smokeOnly = option === "--smoke-only";
if (!site || !UserPoolId || !ClientId || new URL(site).protocol !== "https:") {
  throw new Error("Pass the HTTPS website, Cognito pool ID, and Cognito client ID.");
}
const cognito = new CognitoIdentityProviderClient({});
const testUsers = [];
const runId = randomBytes(5).toString("hex");
let accessToken;

// Creates a Cognito test user with a random strong password and remembers it for cleanup
async function newTestUser(letter) {
  const Username = `luna-qa-${runId}-${letter}@example.com`;
  const Password = `Aa9!${randomBytes(24).toString("hex")}`;
  await cognito.send(new AdminCreateUserCommand({
    UserPoolId, Username, TemporaryPassword: Password, MessageAction: "SUPPRESS",
    UserAttributes: [{ Name: "email", Value: Username }, { Name: "email_verified", Value: "true" }],
  }));
  testUsers.push(Username);
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId, Username, Password, Permanent: true }));
  return { Username, Password };
}

// Signs a test user in and returns their Cognito tokens
async function token({ Username, Password }) {
  const { AuthenticationResult } = await cognito.send(new AdminInitiateAuthCommand({
    UserPoolId, ClientId, AuthFlow: "ADMIN_USER_PASSWORD_AUTH",
    AuthParameters: { USERNAME: Username, PASSWORD: Password },
  }));
  assert.ok(AuthenticationResult?.AccessToken, "Cognito issued an access token");
  return AuthenticationResult;
}

// Calls the class API after a short pause so we stay under the rate limit
// The test fails if the status code is not the one we expect
async function api(path, { method = "GET", body, jwt = accessToken, expect = 200 } = {}) {
  await delay(550);
  const prefix = smokeOnly ? "/api/cs446/" : "/api/class-research/";
  const response = await fetch(new URL(`${prefix}${path}`, site), {
    method,
    headers: {
      ...(jwt ? { authorization: `Bearer ${jwt}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(29_000),
  });
  const result = await response.json();
  assert.equal(response.status, expect, `${method} ${path}: ${result.error || result.message || response.status}`);
  return { result, cache: response.headers.get("x-luna-cache"), requestId: response.headers.get("x-luna-request-id") };
}

try {
  // Check 1: CloudFront serves the website and the Cognito settings
  const website = await fetch(new URL("/dashboard/cs446", site), { signal: AbortSignal.timeout(20_000) });
  assert.equal(website.status, 200, "CloudFront served the website");
  assert.match(await website.text(), /Company filings/);
  const config = await (await fetch(new URL("/config.json", site))).json();
  assert.equal(config.clientId, ClientId);
  // Check 2: a request with no token is blocked
  await api("watchlist", { jwt: null, expect: 401 });
  // Check 3: two separate test users can sign in
  const first = await newTestUser("a");
  const second = await newTestUser("b");
  const auth = await token(first);
  accessToken = auth.AccessToken;
  // An ID token is the wrong kind of token, so the API must reject it
  await api("watchlist", { jwt: auth.IdToken, expect: 401 });
  // Check 4: searching for Apple finds AAPL
  const { result: found } = await api("search?q=Apple");
  assert.deepEqual(found.companies.map(({ symbol }) => symbol), ["AAPL"]);
  // Check 5: the Lambda pulls live AAPL data from SEC EDGAR
  const { result: research } = await api("research/AAPL");
  assert.ok(research.series.length >= 2 && research.filings.length > 0, "SEC EDGAR returned historical financials and recent filings");
  // Normal mode must block the cache skip. Benchmark mode must return the same data both ways
  if (smokeOnly) {
    await api("research/AAPL?cache=bypass", { expect: 403 });
  } else {
    const cached = await api("research/AAPL");
    const bypass = await api("research/AAPL?cache=bypass");
    const { retrievedAt: _cachedAt, ...cachedFields } = cached.result;
    const { retrievedAt: _bypassedAt, ...bypassFields } = bypass.result;
    assert.deepEqual(cachedFields, bypassFields, "Cached and bypassed responses have the same filing values");
    assert.equal(cached.cache, "HIT");
    assert.equal(bypass.cache, "BYPASS");
  }
  // Check 6: saving twice keeps one entry, and it is still there after signing in again
  await api("watchlist/AAPL", { method: "PUT" });
  await api("watchlist/AAPL", { method: "PUT" });
  const signedInAgain = await token(first);
  accessToken = signedInAgain.AccessToken;
  assert.deepEqual((await api("watchlist")).result.companies.map(({ symbol }) => symbol), ["AAPL"]);
  // Check 7: the second user cannot see the first user's list, and removing works
  assert.deepEqual((await api("watchlist", { jwt: (await token(second)).AccessToken })).result.companies, []);
  await api("watchlist/AAPL", { method: "DELETE" });
  assert.deepEqual((await api("watchlist")).result.companies, []);
  // Check 8: Ask Luna answers with citation numbers and real SEC links
  const question = "Summarize the latest reported annual results and how they changed from the prior year.";
  const answer = await api("ask", { method: "POST", body: { question, symbol: "AAPL" } });
  assert.equal(answer.result.model, "Amazon Nova Micro");
  assert.match(answer.result.answer, /\[\d+\]/);
  assert.ok(answer.result.sources.every(({ url }) => url.startsWith("https://www.sec.gov/Archives/edgar/data/")));
  // Save what was checked to smoke.json
  await mkdir(outputDirectory, { recursive: true });
  const { amount, end } = research.series.at(-1);
  const previous = research.series.at(-2);
  const evidence = {
    observedAt: new Date().toISOString(), site, question, verified: [
      "CloudFront served the application and Cognito configuration",
      "API Gateway denied unauthenticated requests and Lambda rejected ID tokens",
      "Cognito issued access tokens for two distinct users",
      "Company search returned AAPL",
      "AWS Lambda retrieved AAPL annual data and filing links from SEC EDGAR",
      "Saving twice produced one row, which persisted after reauthentication",
      "An independent account could not see the row and deletion was reflected",
      "Amazon Bedrock generated an answer with citation markers and SEC links",
    ],
    latest: { amount, end }, previous: { amount: previous.amount, end: previous.end },
    answer: answer.result, answerRequestId: answer.requestId,
  };
  await writeFile(join(outputDirectory, "smoke.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log(`Live smoke passed: ${evidence.verified.length} checks.`);
  // Run the timed benchmark, then make sure every request worked and returned the same data
  if (!smokeOnly) {
    const result = await benchmark(site, accessToken, outputDirectory);
    assert.equal(result.requests.length, 72);
    const bad = result.requests.filter((r) => r.status !== 200 || r.cache !== (r.mode === "cached" ? "HIT" : "BYPASS"));
    assert.equal(bad.length, 0, "All observations completed in their assigned arm");
    const distinct = new Set(result.requests.map((r) => r.dataHash));
    assert.equal(distinct.size, 1, "Both arms returned the same filing data");
    console.log("Live benchmark passed: 72 observations and identical filing data.");
  }
} finally {
  // Always clean up, even when a check failed: empty the test watchlist and delete the test users
  if (accessToken) {
    await api("watchlist/AAPL", { method: "DELETE" }).catch(() => console.error("Could not clean the test watchlist."));
  }
  for (const Username of testUsers) {
    await cognito.send(new AdminDeleteUserCommand({ UserPoolId, Username }));
  }
}
