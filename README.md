<p align="center">
  <img src="terminal/public/brand/luna-icon-256.png" alt="Luna Terminal crescent moon logo" width="112">
</p>

<h1 align="center">Luna Terminal</h1>

<p align="center"><strong>An AI-powered financial research workspace on AWS.</strong><br>Search a company, save it to a private watchlist, and ask a question with sources.</p>

<p align="center">
  <a href="https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446"><img src="https://img.shields.io/badge/AWS-Class_demo-1b5faa" alt="AWS class demo"></a>
  <a href="output/pdf/Patrick_Valdivia_CS446_Final_Project_Report.pdf"><img src="https://img.shields.io/badge/CS_446-Final_report-1b5faa" alt="CS 446 final report"></a>
  <a href="terminal/LICENSE"><img src="https://img.shields.io/badge/Luna_Terminal-MIT-1b5faa" alt="MIT license for the imported Luna Terminal interface"></a>
</p>

Built for **CS 446 Cloud Computing, Fall 2026** by Patrick Valdivia. The class workflow runs on AWS in `us-east-1`. It uses SEC filings and reported financials to help students, individual investors, and independent advisors research a company in one place.

[Live class demo](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446) · [Final report PDF](output/pdf/Patrick_Valdivia_CS446_Final_Project_Report.pdf) · [Report source](docs/REPORT.md) · [Canvas rubric](https://csusm.instructure.com/courses/51735/assignments/925384)

## Contents

- [Why Luna Terminal exists](#why-luna-terminal-exists)
- [What the project implements](#what-the-project-implements)
- [Architecture and trust boundaries](#architecture-and-trust-boundaries)
- [Demo walkthrough](#demo-walkthrough)
- [Data sources and cost controls](#data-sources-and-cost-controls)
- [Experiment design and data collection](#experiment-design-and-data-collection)
- [Results and interpretation](#results-and-interpretation)
- [Getting started](#getting-started)
- [AWS deployment and teardown](#aws-deployment-and-teardown)
- [Changes from the proposal](#changes-from-the-proposal)
- [Repository map and license](#repository-map-and-license)
- [AI-use disclosure](#ai-use-disclosure)

## Why Luna Terminal exists

Company research often requires switching between filing databases, watchlists, and chat tools. Luna brings a small research workflow into one terminal and gives readers the original source behind the answer. The class demo uses eight covered issuers so the workflow and its data requirements are easy to verify.

## What the project implements

| Capability | Implementation |
| --- | --- |
| Sign-in | Invite-only email accounts in Amazon Cognito. |
| Company search | Look up an issuer by ticker or name, compare fiscal-year revenue, and open dated SEC filings. |
| Private watchlist | Add and remove saved companies. DynamoDB stores one entry per user and ticker so repeat saves are idempotent. |
| Sourced research answers | **Ask Luna** uses Amazon Nova Micro with retrieved EDGAR facts and numbered SEC links. |
| Terminal chat | GPT-OSS 120B and Claude Sonnet 4.6 run through Bedrock, with Ollama and compatible endpoints under **Local hosted**. Luna automatically sends each new question to Amazon Bedrock AgentCore Web Search and displays up to four numbered source links with site icons. Questions about unrelated topics, such as coding or restaurants, get one fixed reply: "I only answer questions about stocks, finance or economy." [Open Luna chat](https://d2i8setpdv1n1q.cloudfront.net/dashboard/chat) |
| Reproducible AWS deployment | One CloudFormation stack defines the class infrastructure. Scripts package the original Luna Terminal interface with OpenNext and deploy the separate research Lambda. |
| Measured performance | A three-run AWS experiment compares warm DynamoDB cache hits with direct EDGAR retrieval. |

## Architecture and trust boundaries

![Class research architecture from the browser through Cognito, CloudFront, S3, API Gateway, Lambda, DynamoDB, the SEC, Bedrock, and CloudWatch](docs/architecture.png)

| AWS service | Role and reason for choosing it |
| --- | --- |
| Amazon S3 | Private buckets store static terminal assets and deployment artifacts. S3 serves these files without a dedicated web server. |
| Amazon CloudFront | Provides one HTTPS entry point. It serves static assets through origin access control and forwards research API requests with CDN caching disabled. |
| Amazon Cognito | Holds the user accounts. The sign-in dialog creates an account (8+ characters, a number and a symbol), verifies the email with a 6-digit code, signs in and resets passwords by calling the Cognito user pool API directly; the app client has no secret. |
| Amazon API Gateway | Routes terminal and research requests through an HTTP API, validates Cognito JWTs on the class research path, and throttles requests. |
| AWS Lambda | Hosts the Next.js terminal through OpenNext and runs the class research API in a separate function. Both run on demand for the intermittent demo workload. |
| Amazon DynamoDB | On-demand capacity suits small key-based reads and writes. The table stores user-scoped watchlists, six-hour research cache entries, and atomic AI usage counters. |
| Amazon Bedrock | Provides managed inference without hosting a model server. The research Lambda uses Nova Micro for short filing summaries. The terminal Lambda uses its execution role to call GPT and Claude. |
| Amazon Bedrock AgentCore Web Search | The terminal Lambda uses its IAM execution role to call `InvokeWebSearch` on the AWS-managed `web-search.v1` tool. Luna passes the retrieved excerpts to the selected chat model as evidence. [AgentCore Web Search documentation](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/web-search-api.html) |
| Amazon CloudWatch | Captures request IDs, status, latency, cache outcomes, and AI token usage for troubleshooting. The class log groups retain logs for seven days. |
| AWS CloudFormation | Versions the infrastructure in source control and groups the class resources so they can be redeployed or removed together. |
| AWS Budgets | The existing monthly and class lab alerts provide spending visibility outside the class stack. |

The research handler requires a Cognito **access token** and derives the watchlist owner from the token’s subject. Nova Micro receives the selected company’s retrieved SEC evidence for the question. The backend returns original filing URLs alongside the answer.

## Demo walkthrough

1. Open the [live class demo](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446). Choose **Login** in the lower-left sidebar. With a newly invited account, use **Forgot your password?** to set a password by email.
2. Search for **AAPL**. Open a dated 10-K link and review the annual revenue history.
3. Choose **Save to watchlist**. Sign out and back in to verify the ticker persists. Saving it again produces one entry.
4. Choose **Ask Luna** and use the suggested question about the latest annual results versus the prior year. Follow a numbered source link to EDGAR.

The recorded AWS smoke test verified that unauthenticated calls and ID tokens were rejected, two Cognito accounts had isolated watchlists, repeated saves produced one entry, and the Bedrock answer included citations. The observed AAPL response reported about **$478.8 billion** in fiscal 2026 revenue versus **$416.2 billion** in fiscal 2025. [Live smoke evidence](docs/results/terminal-smoke.json) · [Apple fiscal 2026 Form 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm)

To try web search, open **New chat** and ask “What did NVIDIA report in its latest earnings?” Open a numbered link in the answer’s **Sources** list to review the original page. When search is unavailable or reaches its limit, Luna continues with the other information available to the selected model. [Open New chat](https://d2i8setpdv1n1q.cloudfront.net/dashboard/chat)

## Data sources and cost controls

The class research API reads the SEC’s public EDGAR submissions and XBRL company facts endpoints without an API key. Luna identifies its application and contact in the request user agent, fetches at most two SEC resources on a cache miss, and reuses normalized facts for six hours. The SEC publishes a fair-access maximum of 10 automated requests per second. [EDGAR API documentation](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC fair-access guidance](https://www.sec.gov/about/webmaster-frequently-asked-questions) · [SEC reuse policy](https://www.sec.gov/about/privacy-information)

The separate terminal chat uses the inherited Yahoo Finance quote feed for stock quotes. Yahoo requires express prior permission for automated access under its terms. [Yahoo Terms of Service](https://legal.yahoo.com/us/en/yahoo/terms/otos/index.html)

| Cost control | Setting |
| --- | --- |
| Research requests | API Gateway limits the research route to 2 requests per second with a burst of 2. A warm cache avoids the two SEC calls. |
| Research AI | 5 answers per Cognito user per UTC day. Each Nova Micro call has a 360-token output limit and a 12-second deadline. |
| Shared AI allowance | 30 AI requests per UTC day across the class research API and terminal chat combined. |
| Web search | A separate DynamoDB counter caps the class deployment at 30 chat searches per UTC day. **Recent News** on stock pages searches for reporting dated near the chart's biggest move, with its own cap of 100 searches per UTC day and a six-hour cache per stock and date. AWS includes 5,000 free AgentCore web searches per month, shared across supported Regions and accounts in an AWS organization. [AWS search allowance](https://aws.amazon.com/about-aws/whats-new/2026/11/bedrock-agentcore-free-web-search-queries/) |
| Budget alerts | The $1 monthly budget and separate $5 class lab budget were verified for the report. The alerts remain outside the CloudFormation stack. |
| Cleanup | Remove the class stack and its artifact bucket after the demo using the [teardown steps](#aws-deployment-and-teardown). |

The recorded Nova Micro example used 508 input tokens and 183 output tokens. At the AWS example rates used in the report, that was approximately **$0.000043 for model inference**. Overall deployment costs also depend on request volume, regional pricing, and other AWS services. [AWS Bedrock pricing example](https://aws.amazon.com/blogs/machine-learning/effective-cost-optimization-strategies-for-amazon-bedrock/)

## Experiment design and data collection

**Hypothesis.** A warm DynamoDB cache reduces pooled client-side p95 latency for repeated AAPL research requests by **at least 35%** compared with retrieving the same filings and facts directly from EDGAR.

| Variable | Definition |
| --- | --- |
| Independent | **Cached** reads a warm DynamoDB entry. **Bypass** skips DynamoDB research cache reads and writes and fetches the same two EDGAR resources. |
| Dependent | Client elapsed milliseconds from request dispatch until the full HTTP response body was read. |
| Controlled | Same AAPL ticker, CloudFront URL, `us-east-1` stack, one client process on Node.js v24.16.0, test account, request cadence, and response schema. CDN caching was disabled for API requests. |
| Validation fields | Run, pair, mode, HTTP status, cache marker, request ID, canonical payload SHA-256, and an error field for failed requests. |

1. Enable benchmark mode on the AWS stack and use an authenticated test account. Target `/api/class-research/research/AAPL` through CloudFront.
2. For each of **three runs**, make two unmeasured warm-up requests and confirm a DynamoDB **HIT**.
3. Send **12 pairs per run**, one request per arm in each pair. Alternate which arm goes first, invert the first pair’s order across successive runs, and wait 550 ms between completed requests and the next dispatch.
4. Start `performance.now()` just before dispatch and stop after reading the full response body. The client uses a 28-second deadline, bearer authentication, and a `no-store` request.
5. Check for HTTP 200 and the expected **HIT** or **BYPASS** marker. Sort JSON keys and drop the retrieval timestamp before hashing so both arms can be compared against the same payload.

The saved dataset has **72 measured observations**, 36 per arm. All returned HTTP 200 with the expected marker and identical canonical filing data. [Raw CSV](docs/results/latency.csv) · [Raw JSON with run configuration](docs/results/latency.json) · [Benchmark script](scripts/benchmark.mjs)

## Results and interpretation

| Run | n per arm | Cached p50 (ms) | Cached p95 (ms) | Bypass p50 (ms) | Bypass p95 (ms) | p95 reduction |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 12 | 285.65 | 341.29 | 984.47 | 1,316.95 | 74.08% |
| 2 | 12 | 242.91 | 313.81 | 973.48 | 1,115.70 | 71.87% |
| 3 | 12 | 275.94 | 426.58 | 926.54 | 1,007.38 | 57.65% |
| **Pooled** | **36** | **275.94** | **378.49** | **940.99** | **1,181.45** | **67.96%** |

![Individual cached and bypass response times, p50 and p95 for each run, and the paired saving for every pair](docs/results/latency.png)

The analysis used the median, an inclusive linearly interpolated p95, and paired latency differences. **The hypothesis was supported under the measured conditions.** Pooled p95 fell by 67.96%, above the 35% threshold, and each run exceeded the threshold. The cached request was faster in **36 of 36 pairs**, with a median saving of **695.84 ms** (exact sign test p ≈ 2.9 × 10⁻¹¹). A bootstrap of the pooled p95 reduction gives a 95% interval of **59.7% to 77.0%**, entirely above the threshold. Avoiding the two upstream SEC calls is a plausible explanation. [Computed summary](docs/results/summary.json) · [Analysis script](scripts/analyze.py)

The experiment used one ticker, one region, one machine, and sequential requests. Each run had 12 measurements per arm, so individual p95 estimates are sensitive to unusually slow requests. The timings cover the research API and exclude the terminal proxy, rendering, and AI generation. More tickers, cold caches, concurrent clients, and additional regions would test how far the results generalize.

## Getting started

Use Node.js 22 or newer. Run these commands from the repository root.

```powershell
npm ci
npm run setup:terminal
npm test
npm start
```

Open [local Luna chat](http://localhost:3000/dashboard/chat). For both hosted chat models on localhost, first run the AWS sign-in command below and set `$env:AWS_PROFILE = "aws-luna-cs446"` in the same PowerShell session before starting the app. To use your own model server, choose **Local hosted** in chat. The local Company filings page uses the deployed research backend by default.

## AWS deployment and teardown

Use PowerShell, AWS CLI v2, Node.js 22 or newer, and an AWS profile for the intended class account. CloudFormation outputs include the website URL, Cognito pool ID, and Cognito client ID.

```powershell
aws login --profile aws-luna-cs446 --region us-east-1
$env:AWS_PROFILE = "aws-luna-cs446"
$env:AWS_REGION = "us-east-1"
./scripts/deploy.ps1 -AccountId YOUR_AWS_ACCOUNT_ID
```

For an invited reviewer, run `node scripts/provision-user.mjs POOL_ID REVIEWER_EMAIL` with the class profile active. The script generates the initial password in memory. The reviewer sets a password with **Forgot password?** in the sign-in dialog, or creates an account there. The code repository is public, so reviewers need no GitHub access to read it.

| Task | Command |
| --- | --- |
| Verify the deployed demo | `node scripts/verify-aws.mjs SITE_URL POOL_ID CLIENT_ID .build/smoke --smoke-only` |
| Reproduce the benchmark | `./scripts/deploy.ps1 -AccountId YOUR_AWS_ACCOUNT_ID -Benchmark`, then `node scripts/verify-aws.mjs SITE_URL POOL_ID CLIENT_ID docs/results`. Requires permission to create temporary Cognito test users. The script removes them when it finishes. |
| Regenerate the statistics and figure | Run `python scripts/analyze.py` with Matplotlib installed. It reads the saved JSON under `docs/results`. |
| Rebuild the report PDF | Run `python scripts/build-report.py` with `markdown-it-py` installed. It prints `docs/REPORT.md` to `output/pdf` with headless Edge or Chrome. |
| Restore demo settings after measuring | Run `./scripts/deploy.ps1 -AccountId YOUR_AWS_ACCOUNT_ID`. The normal configuration disables bypass mode. |

After the demo, retain the report and results and run `./scripts/teardown.ps1 -AccountId YOUR_AWS_ACCOUNT_ID`. The script checks the selected account, empties the site bucket, waits for CloudFormation to delete the stack, and removes the separate artifact bucket. Teardown is pending while the class demo is available. The account’s existing AWS Budgets alerts sit outside the stack. [Teardown script](scripts/teardown.ps1)

## Changes from the proposal

The proposal covered charts, market sentiment, company news, portfolio comparisons, watchlists, and AI research. The class demo narrowed that scope to a complete **sign-in → search → watchlist → cited answer** workflow and added Cognito. SEC EDGAR provides the demo’s fundamentals and issuer filings. Broader market coverage, publisher news, portfolio comparison, and subscriptions remain outside the evaluated workflow. The imported terminal still includes separate research views and general chat.

## Repository map and license

| Path | Purpose |
| --- | --- |
| [terminal/](terminal/) | Imported Next.js terminal, class demo UI, and OpenNext build. |
| [src/](src/) | Authenticated company search, SEC retrieval, watchlists, and sourced answers. |
| [infra/template.yml](infra/template.yml) | CloudFormation template for the class AWS stack. |
| [scripts/](scripts/) | Deployment, temporary test users, benchmark, analysis, and teardown. |
| [test/](test/) | Class API tests for access control, watchlist isolation, cache behavior, and answer sources. |
| [docs/](docs/) | Report source, architecture diagram, and raw and analyzed experiment data. |

The terminal was imported from my earlier Luna Terminal project. It keeps its original [MIT license](terminal/LICENSE).

## AI-use disclosure

Claude Code helped with debugging and guidance while I built the system. See the [report's disclosure](docs/REPORT.md#7-ai-use-disclosure).
