# Luna Terminal

CS 446 Final Project Report · Patrick Valdivia (solo project) · Fall 2026

[Live class deployment](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446) · [Code repository and README](https://github.com/Darthh/AWSLunaCS446) · [Raw experiment data](https://github.com/Darthh/AWSLunaCS446/tree/main/docs/results) · [Inherited Luna-LPL11 source](https://github.com/Darthh/Luna-LPL11-Hackathon)

**Summary.** Luna Terminal is a serverless financial research workspace on AWS. A signed-in user searches for a company, reads its annual revenue and dated SEC filings, saves it to a private watchlist, and asks Luna a question. Luna answers with numbered links to the SEC source documents. The class stack uses one CloudFormation template in `us-east-1`. It combines CloudFront, private S3, Cognito, API Gateway, two Lambda functions, DynamoDB, Amazon Bedrock and CloudWatch. The experiment tested whether a warm DynamoDB research cache cuts pooled p95 client latency by at least 35% compared with fetching the same data directly from SEC EDGAR. Across 3 runs and 72 measured requests, pooled p95 fell by **67.96%** (bootstrap 95% interval 59.7% to 77.0%). The cached request was faster in **36 of 36** pairs. The hypothesis was supported under the measured conditions.

## 1. System design

### 1.1 Problem and users

Company research usually means moving between a filing database, a watchlist and a chat tool, and AI answers often come without the source behind them. Luna puts a small research workflow in one place for finance students, individual investors and independent advisors. Every answer about a company comes with the original filing. The class demo covers eight issuers so that the workflow and its data needs are easy to check.

### 1.2 Demo workflow

1. Open the [class deployment](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446) and choose **Login** at the lower left. Create an account with an email address, or sign in. Cognito emails a 6-digit code to verify a new account.
2. Search for **AAPL**. The page shows fiscal-year revenue and dated links to Apple's 10-K filings on EDGAR.
3. Choose **Save to watchlist**. Saving it again still leaves one entry. Sign out and back in, and the ticker is still there. A second account cannot see it.
4. Choose **Ask Luna** with the suggested question about the latest annual results. Nova Micro answers in a few sentences with numbered citations. Each number links to the filing it came from.

### 1.3 Architecture

![Architecture: the browser reaches CloudFront, which serves private S3 assets and forwards API calls to API Gateway. API Gateway validates the Cognito JWT and invokes the research Lambda, which uses DynamoDB, SEC EDGAR, Bedrock and CloudWatch. A second Lambda runs the Next.js terminal through OpenNext.](architecture.png)

**Request path for one research question.**

1. The browser loads the terminal from CloudFront. Static assets come from a private S3 bucket through origin access control. Page requests go to the terminal Lambda (Next.js packaged with OpenNext).
2. The sign-in dialog calls the Cognito user pool API and receives a one-hour access token.
3. The browser calls `/api/class-research/...` through CloudFront with `Authorization: Bearer <access token>`. CloudFront does not cache API responses.
4. API Gateway's JWT authorizer checks the token's issuer and audience. The research Lambda then also requires `token_use = access` and takes the user ID from the token's `sub` claim, never from the request body.
5. Lambda reads DynamoDB first. On a hit, it returns the stored research (`HIT`). On a miss, it fetches the issuer's submissions and XBRL company facts from SEC EDGAR, normalizes them, writes a six-hour cache entry and returns them (`MISS`).
6. For **Ask Luna**, Lambda reserves one unit of the per-user and stack-wide daily AI allowance in DynamoDB, sends the retrieved SEC facts to Nova Micro, and attaches the source links itself.
7. Each request writes one structured CloudWatch log line with request ID, route, status, latency, cache outcome and AI token counts.

### 1.4 Why each AWS service

| Service | Role in Luna | Why it was chosen | Alternative considered |
| --- | --- | --- | --- |
| Amazon S3 | Private bucket for built web assets. Separate bucket for deployment packages. | Durable, pay-per-GB storage with no server to run. | Amplify Hosting. It would duplicate the CloudFront setup that the terminal already needs. |
| Amazon CloudFront | One HTTPS entry point. Caches static assets and forwards `/api/*` uncached. | Free TLS and edge caching, with origin access control that keeps S3 private. `PriceClass_100` limits it to the lowest-cost edge locations. | Serving straight from S3 website hosting. That would need a public bucket and has no HTTPS. |
| Amazon Cognito (Lite tier) | Email sign-up with code verification, sign-in and password reset. | Managed users and JWTs, free for the first 10,000 monthly active users. | Custom auth in Lambda. That means storing password hashes ourselves, which is riskier and more code. |
| Amazon API Gateway (HTTP API) | Routes terminal and research traffic. Validates JWTs and throttles requests. | Built-in JWT authorizer and per-route throttling at $1.00 per million requests. | REST API. Its extra features are not needed here and it costs about 3.5 times more. |
| AWS Lambda | Research API (Node.js 22, arm64, 256 MB, 25 s timeout). Terminal SSR through OpenNext (1,024 MB). | The demo has short, irregular traffic. Lambda bills per request and per millisecond, and arm64 is cheaper per GB-second. | EC2 or Fargate. Either would bill around the clock even when nobody is using the demo. |
| Amazon DynamoDB (on-demand) | Watchlists keyed by Cognito `sub`. Six-hour research cache with TTL. Atomic daily AI counters. | Single-digit-millisecond key lookups, TTL that deletes stale cache entries for free, and conditional writes for exact quotas. | RDS or ElastiCache. Both bill per hour and need a VPC. |
| Amazon Bedrock (Nova Micro) | Short answers grounded in the retrieved SEC facts. | Managed inference at $0.035 per million input and $0.14 per million output tokens, called through IAM with no API key to store. | Self-hosting a model on a GPU instance. Far more expensive for a few calls a day. |
| Amazon CloudWatch Logs | Structured request logs and AI token usage, kept for seven days. | Built into Lambda. Short retention keeps storage cost near zero. | A third-party logging service. That adds another account and data leaving AWS. |
| AWS CloudFormation | One template ([infra/template.yml](https://github.com/Darthh/AWSLunaCS446/blob/main/infra/template.yml)) defines every class resource. | Repeatable deploys and a single command that deletes everything after the demo. | Console click-ops. It cannot be reviewed, repeated or cleanly torn down. |
| AWS Budgets | $1 monthly budget and a separate $5 class-lab budget, with email alerts. | Early warning before spend grows. Kept outside the stack so the alerts survive teardown. | No alert. Spend would only show up on the monthly bill. |

The terminal chat, which is outside the graded workflow, also calls Claude Sonnet 4.6 and GPT-OSS 120B through Bedrock. It uses Bedrock AgentCore Web Search for current news. Both share the same daily AI allowance described in Section 2.

### 1.5 Security and access control

- **Identity.** API Gateway rejects requests without a valid Cognito JWT. Lambda also rejects ID tokens, so only access tokens work. Access tokens expire after one hour. The app client has no secret, and `PreventUserExistenceErrors` hides whether an email is registered.
- **Data isolation.** Every watchlist key starts with the caller's Cognito `sub`. The smoke test confirmed that a second account could not read the first account's watchlist.
- **Least privilege.** The research Lambda role can write only to its own log group, use five DynamoDB actions on its one table, and invoke only the Nova Micro model ARN. The terminal role can invoke only its listed GPT-OSS and Claude Sonnet ARNs and the one AgentCore `web-search.v1` tool. It can use only its S3 cache prefix, and in DynamoDB it can update only the three global counter keys (`AI#GLOBAL`, `WEB_SEARCH#GLOBAL`, `NEWS#GLOBAL`).
- **Private storage.** The site bucket blocks public access. Only the CloudFront distribution can read it, through origin access control.
- **Abuse limits.** Research routes are throttled to 2 requests per second with a burst of 2. The API's default route allows 10 per second with a burst of 20.

### 1.6 Data source and terms

The research API uses the SEC's public EDGAR submissions and XBRL company-facts endpoints, which need no API key. The SEC permits reuse of this public information and asks automated clients for at most 10 requests per second and a descriptive user agent. Luna sends its application name and a contact address in the user agent. It makes at most two SEC requests on a cache miss, and the six-hour cache absorbs repeat lookups. [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC fair access](https://www.sec.gov/about/webmaster-frequently-asked-questions) · [SEC reuse policy](https://www.sec.gov/about/privacy-information)

## 2. Cost and teardown

### 2.1 Cost controls built into the stack

| Control | Setting | What it protects against |
| --- | --- | --- |
| Research cache | DynamoDB entry per ticker, TTL six hours | Repeated SEC calls and Lambda time on popular tickers |
| Research throttling | 2 requests/s, burst 2, on the research routes | Request floods and SEC fair-access violations |
| Per-user AI quota | 5 Ask Luna answers per user per UTC day | One account running up model costs |
| Stack-wide AI quota | 30 AI calls per UTC day across Ask Luna and terminal chat | Total model spend, however many accounts exist |
| Model limits | Nova Micro: 360 output tokens, 12-second deadline | Long, expensive generations |
| Web search caps | 30 chat searches and 100 Recent News searches per UTC day, six-hour news cache | AgentCore charges past the 5,000 free monthly searches |
| Log retention | 7 days on every class log group | Growing CloudWatch storage |
| Budget alerts | $1 monthly budget (two actual-spend alerts and one forecast alert) and a $5 class-lab budget | Unnoticed spend |

### 2.2 Unit prices used (us-east-1)

| Service | Price |
| --- | --- |
| Cognito Lite | First 10,000 monthly active users free |
| API Gateway HTTP API | $1.00 per million requests |
| Lambda (arm64) | $0.20 per million requests and $0.0000133334 per GB-second. Free tier: 1 million requests and 400,000 GB-seconds per month |
| DynamoDB on-demand | $0.125 per million read request units and $0.625 per million write request units |
| Bedrock Nova Micro | $0.035 per million input tokens and $0.14 per million output tokens |
| AgentCore Web Search | First 5,000 queries per month free, then $7.00 per 1,000 |
| S3 Standard | $0.023 per GB-month |
| CloudFront | Always-free tier of 1 TB and 10 million requests per month |
| CloudWatch Logs | $0.50 per GB ingested |

[Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) · [Lambda pricing](https://aws.amazon.com/lambda/pricing/) · [Cognito pricing](https://aws.amazon.com/cognito/pricing/) · [AgentCore pricing](https://aws.amazon.com/bedrock/agentcore/pricing/) · [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/) · [DynamoDB pricing](https://aws.amazon.com/dynamodb/pricing/on-demand/)

### 2.3 Monthly workload estimate

**Measured unit cost.** One recorded Ask Luna answer used 508 input tokens and 183 output tokens. That is about **$0.000043** per answer.

**Class deployment as configured.** The stack-wide cap allows at most 30 AI calls per day, about 930 per month. If every capped call went to Nova Micro, model cost would be about **$0.04 per month**. The same calls on Claude Sonnet 4.6 in the terminal chat (about $3.30 and $16.50 per million input and output tokens with US cross-region routing, and about 4,000 input and 600 output tokens per call) would be about **$21 per month**. That is the worst case, reached only if the cap is hit every day. The $1 budget alert would fire within the first days of such use. The capped web searches (at most 130 a day, about 4,030 a month) stay inside the free 5,000. Request-based services stay within their free tiers at class traffic levels.

**Scenario: 10,000 monthly users with the AI caps raised.** Each user makes 20 company searches, 4 watchlist calls and 5 Ask Luna answers, and loads 10 terminal pages per month. The scenario assumes a 90% research cache hit rate (there are 8 issuers and a six-hour cache) and these Lambda durations: 0.2 s on a hit, 1.0 s on a miss, 3 s for an answer and 0.8 s for a terminal page.

| Item | Volume per month | Cost per month |
| --- | ---: | ---: |
| Cognito | 10,000 monthly active users | $0.00 (free tier) |
| API Gateway | 390,000 requests | $0.39 |
| Lambda | 390,000 requests, 132,500 GB-seconds | $1.85 ($0.00 within the free tier) |
| DynamoDB | 320,000 read and 240,000 write request units | $0.19 |
| Bedrock Nova Micro | 50,000 answers | $2.17 |
| CloudWatch Logs | about 0.8 GB | $0.39 |
| S3 and CloudFront | under 1 GB stored, under 1 TB transferred | $0.02 |
| **Total** | | **about $5.00 (about $3.16 with the Lambda free tier)** |

The scenario shows that the AI and search caps matter most. If each of the 10,000 users ran 5 chat web searches, 45,000 of those searches would exceed the free 5,000 and cost about **$315 per month**. That single line would be larger than everything else combined. This is why the class stack caps web search and caches Recent News.

### 2.4 Teardown

After the presentation, the class stack is removed with one command. The report, raw data and code stay in the repository.

```powershell
aws login --profile aws-luna-cs446 --region us-east-1
./scripts/teardown.ps1 -AccountId <account-id>
```

[scripts/teardown.ps1](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/teardown.ps1) checks that the profile points to the expected account and empties the site bucket. It then deletes the `aws-luna-cs446` CloudFormation stack, waits for AWS to confirm the deletion, and removes the separate artifact bucket. The stack holds every class resource: CloudFront, the site bucket, Cognito, API Gateway, both Lambda functions and their IAM roles, DynamoDB and the log groups. The script removes the artifact bucket separately. The stack is tagged `Project=AWSLunaCS446` and `Course=CS446`, so its costs can be filtered in Cost Explorer. To verify, `aws cloudformation describe-stacks --stack-name aws-luna-cs446` should report that the stack does not exist. The budgets are kept on purpose so the account stays monitored. **Status:** the stack stays up for the live demo, and teardown runs after the final presentation.

## 3. Working demo evidence

| Check | Result | Evidence |
| --- | --- | --- |
| End-to-end AWS smoke test (Nov 28, 2026) | All 8 checks passed: CloudFront delivery, unauthenticated request denied, ID token rejected, access tokens for two users, AAPL search, live EDGAR retrieval, idempotent and private watchlist, Bedrock answer with SEC citations | [terminal-smoke.json](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/terminal-smoke.json) |
| Recorded answer | Apple revenue of about $478.8 billion for the year ended Sep 26, 2026, versus $416.2 billion the year before, citing the Form 10-K filed Nov 3, 2026 | [Apple fiscal 2026 Form 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm) |
| Unit tests (Dec 11, 2026) | 4 of 4 pass: access-token requirement, per-user watchlists, cache and bypass return identical research, citations and quota denial | `npm test`, [test/handler.test.mjs](https://github.com/Darthh/AWSLunaCS446/blob/main/test/handler.test.mjs) |
| Live endpoint check (Dec 11, 2026) | Class dashboard and chat return HTTP 200. An unauthenticated research request returns HTTP 401 | `curl` against the CloudFront URL |
| Demo configuration | The deployed stack has benchmark bypass disabled, so users cannot skip the cache | Normal `deploy.ps1` run without `-Benchmark` |

## 4. Experiment

### 4.1 Hypothesis

**For repeated AAPL research requests through the deployed AWS endpoint, a warm DynamoDB research cache reduces pooled client-side p95 latency by at least 35% compared with fetching the same data directly from SEC EDGAR.**

The reduction is computed as `100 × (1 − cached p95 / bypass p95)` over all 36 requests per arm. The hypothesis is false if the pooled reduction is below 35%. That could happen if DynamoDB reads, Lambda overhead or the network path dominated the response time, so that skipping the SEC calls saved little. The 35% threshold was set before measuring. It means removing two upstream HTTPS calls should save at least a third of the tail latency to be worth the cache's extra complexity.

### 4.2 Experiment design

| Variable | Definition |
| --- | --- |
| Independent variable | **Cache mode**, two arms. **Cached** reads a warm DynamoDB entry (`HIT`). **Bypass** (the comparison arm) skips the cache read and write and fetches the same two EDGAR resources on every request (`BYPASS`). |
| Dependent variable | Client elapsed time in milliseconds, from just before `fetch` is called until the full response body has been read. Summarized as p50 and p95 for each run and pooled. |
| Controlled variables | Ticker (AAPL), CloudFront URL and region (`us-east-1`), deployed stack version, Lambda configuration (256 MB, arm64, Node.js 22), one client machine and one Node.js v24.16.0 process, one authenticated test account, sequential requests, 550 ms pacing, a 28 s client timeout, `no-store` requests, CloudFront API caching disabled, the same response schema. |
| Secondary observations | HTTP status, cache marker, API Gateway request ID, SHA-256 of the canonical payload. |

**Pairing and order.** Each run has 12 pairs. Each pair is one cached and one bypass request sent back to back, so both arms see the same network conditions. The arm that goes first alternates within a run. The first pair's order also flips between runs (Run 1 starts bypass-first, Run 2 cached-first, Run 3 bypass-first). This balances any order or warm-connection effect across the arms (Appendix A shows the order of every pair).

**Runs.** There are three independent runs. Each starts with its own warm-up and its own HIT check, which shows whether the result repeats rather than coming from a single burst.

**Why p95.** Users notice slow requests, and the rubric asks for tail latency. With 12 values per arm, p95 by inclusive linear interpolation lies between the two largest observations, so the pooled p95 over 36 values is the primary metric. The per-run p95 values show the spread between runs.

### 4.3 Data collection procedure

1. **Deploy the measurement configuration.** `./scripts/deploy.ps1 -AccountId <id> -Benchmark` sets `BenchmarkEnabled=true`. Only in this mode does the research route accept `?cache=bypass` from an authenticated caller.
2. **Create the client identity.** `node scripts/verify-aws.mjs <site> <pool> <client> docs/results` creates a temporary Cognito test user and obtains an access token. It then runs [scripts/benchmark.mjs](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/benchmark.mjs) and deletes the test users at the end.
3. **Generate the workload.** For each of three runs, the script first sends two unmeasured requests to `GET /api/class-research/research/AAPL`. The first fills the cache if needed, and the second must return `HIT`, otherwise the run stops. It then sends 12 pairs, one cached and one `?cache=bypass` request each, alternating which goes first. It waits 550 ms after each response before the next request, which keeps the load under the 2 requests per second route limit.
4. **Measure.** The timer starts (`performance.now()`) immediately before `fetch` and stops after `await response.text()`. Each request carries `Authorization: Bearer <access token>` and `cache-control: no-store`, with a 28-second abort. Timeouts and HTTP errors are recorded in the same dataset instead of being dropped.
5. **Validate every observation.** Status must be 200 and the marker must be `HIT` or `BYPASS` as expected. The JSON body is canonicalized (keys sorted, retrieval timestamp removed) and hashed with SHA-256. All 72 hashes must match, which shows both arms returned the same filing data. A pilot run showed that DynamoDB and the upstream path return keys in different orders, which is why the final runs use the canonical hash.
6. **Save and analyze.** The script writes [latency.json](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/latency.json) (configuration plus all requests) and [latency.csv](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/latency.csv). `python scripts/analyze.py` refuses to proceed if any request failed, any hash differs, or any run or arm is incomplete. It then writes [summary.json](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/summary.json) and the figure.
7. **Restore the demo configuration.** Run `./scripts/deploy.ps1 -AccountId <id>` without `-Benchmark`, which disables bypass again.

**Measurement configuration.** The run started on 2026-11-28 at 02:48 UTC from a single Windows client, using Node.js v24.16.0 over the public internet to CloudFront. The path was CloudFront, then the API Gateway HTTP API, then the research Lambda (256 MB, arm64), then DynamoDB on-demand and, for bypass, SEC EDGAR.

### 4.4 Data collected

The dataset has **72 measured observations**: 3 runs × 12 pairs × 2 arms. All 72 returned HTTP 200 with the expected marker and the same canonical payload hash. There were no failures or timeouts. Every observation is listed in Appendix A and in the raw CSV.

| Run | Arm | n | min | p25 | p50 | p75 | p95 | max |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Cached | 12 | 151.13 | 218.12 | 285.65 | 298.10 | 341.29 | 371.40 |
| 1 | Bypass | 12 | 827.83 | 915.09 | 984.47 | 1,093.68 | 1,316.95 | 1,488.67 |
| 2 | Cached | 12 | 108.24 | 209.41 | 242.91 | 281.81 | 313.81 | 332.67 |
| 2 | Bypass | 12 | 793.45 | 898.64 | 973.48 | 981.72 | 1,115.70 | 1,196.44 |
| 3 | Cached | 12 | 112.70 | 173.26 | 275.94 | 294.98 | 426.58 | 459.37 |
| 3 | Bypass | 12 | 837.17 | 884.39 | 926.54 | 942.57 | 1,007.38 | 1,059.86 |
| All | Cached | 36 | 108.24 | 177.17 | 275.94 | 295.38 | 378.49 | 459.37 |
| All | Bypass | 36 | 793.45 | 886.95 | 940.99 | 988.20 | 1,181.45 | 1,488.67 |

All values are client latency in milliseconds. Percentiles use inclusive linear interpolation.

### 4.5 Data analysis

Four analyses were used. Each one compares both arms in every run.

**(a) Percentiles per run and pooled (primary test).**

| Run | Cached p50 | Cached p95 | Bypass p50 | Bypass p95 | p95 reduction | Meets 35%? |
| --- | ---: | ---: | ---: | ---: | ---: | :---: |
| 1 | 285.65 | 341.29 | 984.47 | 1,316.95 | 74.08% | Yes |
| 2 | 242.91 | 313.81 | 973.48 | 1,115.70 | 71.87% | Yes |
| 3 | 275.94 | 426.58 | 926.54 | 1,007.38 | 57.65% | Yes |
| **Pooled** | **275.94** | **378.49** | **940.99** | **1,181.45** | **67.96%** | **Yes** |

The median (p50) fell by 70.7% pooled, from 940.99 ms to 275.94 ms. The tail result holds for the median as well.

![Panel A plots every request by run and arm with its median. Panel B plots p50 and p95 by run for each arm. Panel C plots the paired saving (bypass minus cached) for every pair with the run median.](results/latency.png)

**(b) Distribution and run-to-run spread (Figure, panels A and B).** The two arms do not overlap anywhere. The slowest cached request (459.37 ms) is faster than the fastest bypass request (793.45 ms). Cached p95 varied from 313.81 to 426.58 ms across runs, and bypass p95 from 1,007.38 to 1,316.95 ms. The bypass arm has the wider overall range (793 to 1,489 ms, against 108 to 459 ms for cached), which is expected because it depends on SEC response times. Per-run interquartile ranges were 58 to 179 ms for bypass and 72 to 122 ms for cached.

**(c) Paired differences (panel C).** Within each pair, saving = bypass − cached. The cached request was faster in **12 of 12 pairs in every run (36 of 36)**. The median saving was 723.50 ms in Run 1, 733.59 ms in Run 2 and 654.61 ms in Run 3, or 695.84 ms pooled. The smallest saving in any pair was 377.80 ms. An exact two-sided sign test against a 50/50 chance gives **p ≈ 2.9 × 10⁻¹¹**.

**(d) Uncertainty of the pooled p95 reduction.** A bootstrap with 10,000 resamples, drawing with replacement within each run and arm (seed 446), gives a **95% interval of 59.73% to 77.00%**. The whole interval is above the 35% threshold, so the conclusion does not depend on a lucky draw of tail values.

The analysis is fully scripted in [scripts/analyze.py](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/analyze.py). It uses no means, only medians, percentiles and paired differences.

### 4.6 Interpretation and conclusion

**Conclusion: supported, under the measured conditions.** Pooled p95 fell by 67.96%, almost twice the 35% threshold. Each run passed the threshold on its own (74.08%, 71.87%, 57.65%), and the bootstrap interval sits entirely above it.

**Why the data supports it.** Both arms share the same client, CloudFront, API Gateway, Lambda and response size. The only difference is two HTTPS requests from Lambda to `data.sec.gov` (the submissions index and the XBRL company-facts file) plus normalizing the facts, against one DynamoDB `GetItem`. The paired savings of roughly 650 to 730 ms per run match the cost of those two upstream calls. Apple's company-facts file is large, so the facts call is the bigger of the two. The cached arm's absolute latency (p50 around 276 ms) is mostly the shared path of client network, CloudFront, API Gateway and Lambda. That shared floor is why the reduction is about 68% rather than close to 100%.

**Run-to-run differences.** Run 3 had the smallest reduction (57.65%), for two reasons. Its cached arm had two slower requests (459.37 and 399.75 ms) that pushed the cached p95 up, and its bypass arm happened to be the fastest of the three runs (p95 1,007.38 ms). Bypass p95 fell steadily from Run 1 to Run 3, which points to SEC-side or network variation during the measurement window rather than a change in Luna. Even in the least favorable run, the reduction cleared the threshold by about 23 percentage points.

**Limits and threats to validity.**

- *Internal validity.* The runs were sequential, from one client, within a few minutes on one evening. Time-of-day drift was handled by pairing requests and alternating their order, but not removed. Lambda stayed warm, so cold starts are not included. The pacing kept requests from overlapping.
- *Construct validity.* Client latency includes the public internet path to CloudFront. That adds noise but is what a user experiences. The benchmark targets the research API directly and leaves out page rendering, the terminal proxy and AI generation time.
- *External validity.* The test used one ticker (AAPL, a large XBRL file), one region and a warm cache only. A real workload mixes hits and misses. With hit rate *h*, expected latency falls roughly in proportion to *h*, so a low-traffic ticker that is rarely cached would see little benefit. Results could differ for small issuers with smaller filings, for concurrent clients (where SEC rate limits and Lambda concurrency matter), and from other regions.
- *Statistical.* With 12 values per arm, each run's p95 depends on the two slowest requests, so per-run p95 values are noisy. Pooling, the bootstrap interval and the paired sign test reduce that dependence on a single run.

**What would change the conclusion.** The bootstrap lower bound (59.73%) is about 25 percentage points above the threshold. The conclusion would flip only if the SEC served responses much faster, or if the shared path (network, CloudFront, Lambda) became much slower, so that the cache saved a smaller share of the total. A follow-up study could add cold-cache requests, several tickers of different filing sizes, concurrent clients and a second region.

## 5. Changes from the proposal

| Proposal | What was delivered | Reason |
| --- | --- | --- |
| Stock charts, market sentiment, company news, portfolio comparisons and watchlists in the first version | The graded workflow is search, watchlist and one cited AI answer for eight SEC issuers. The imported terminal keeps chat and some research pages, but charts, sentiment, news and portfolio comparison are outside the evaluated workflow. | The proposal feedback asked to pick the demo path first. A complete, measurable path beat many partial features. |
| "Market data integrations" with no named provider | SEC EDGAR filings and XBRL company facts | The feedback asked to check the data terms. EDGAR is public, free, documented and allows reuse within fair-access limits. |
| Sign-in mentioned only in the demo | Amazon Cognito user pool with email verification, one-hour access tokens, JWT validation in API Gateway and an access-token check in Lambda | The feedback asked to add Cognito. It also gives each watchlist a trusted owner ID. |
| S3, CloudFront, API Gateway, Lambda, DynamoDB, Bedrock, CloudWatch | All delivered as proposed, defined in one CloudFormation template. A second Lambda serves the Next.js terminal through OpenNext. | The terminal UI was reused from the earlier Luna-LPL11 project (MIT license) instead of being rebuilt. |
| Cache repeated requests, limit AI calls, keep the Lab 3 budget alert, remove the deployment after the demo | All kept. Added the six-hour TTL cache, per-user and stack-wide AI quotas, route throttling, web search caps, seven-day log retention and a teardown script. | The cache also became the subject of the experiment. |
| A future subscription with higher AI limits | Not built | Out of scope for the class. Quotas are already stored per user, so a paid tier could raise them later. |
| (not in proposal) | Bedrock AgentCore Web Search in the terminal chat, with up to six numbered sources | Gives chat answers current sources, within the free 5,000 searches per month. |

## 6. Code repository and README

The code is at [github.com/Darthh/AWSLunaCS446](https://github.com/Darthh/AWSLunaCS446). The repository is private, so reviewers need GitHub access. Its [README](https://github.com/Darthh/AWSLunaCS446#readme) covers the purpose, architecture, a demo walkthrough, the data sources and cost controls, the experiment, local setup (`npm ci`, `npm test`, `npm start`), deployment, reproduction and teardown.

| Path | Contents |
| --- | --- |
| `src/` | Research Lambda: auth checks, SEC retrieval and normalization, cache, watchlists, quotas, Bedrock answers |
| `infra/template.yml` | CloudFormation template for every class AWS resource |
| `scripts/` | Deploy, teardown, test-user provisioning, smoke test, benchmark, analysis |
| `test/` | Unit tests for access control, watchlist isolation, cache equivalence and citations |
| `docs/` | This report, the architecture diagram, raw and analyzed experiment data |
| `lpl11/` | Imported Luna-LPL11 Next.js terminal with the class sign-in dialog and research page (MIT license) |

## 7. AI-use disclosure

OpenAI Codex helped with debugging and guidance while the system was built. Anthropic Claude Code helped organize and format this report and the presentation slides, and added the spread table, sign test and bootstrap interval to the existing analysis script. All measurements come from the deployed AWS stack and are reproducible from the saved raw data. Inside the application, Amazon Bedrock Nova Micro writes each research answer from retrieved SEC evidence, and the interface shows the source links next to it.

<!-- pagebreak -->

## Appendix A. Raw latency for every pair

Client latency in milliseconds. "Order" shows which arm was sent first in the pair (C = cached, B = bypass). Every request returned HTTP 200 with the expected `HIT` or `BYPASS` marker and the same canonical payload hash (`942ddcd4…c54702`).

<div class="raw">

| Pair | Run 1 order | Run 1 cached | Run 1 bypass | Run 2 order | Run 2 cached | Run 2 bypass | Run 3 order | Run 3 cached | Run 3 bypass |
| ---: | :---: | ---: | ---: | :---: | ---: | ---: | :---: | ---: | ---: |
| 1 | B, C | 156.40 | 1,176.46 | C, B | 282.07 | 919.53 | B, C | 294.72 | 917.42 |
| 2 | C, B | 279.13 | 927.20 | B, C | 222.71 | 975.57 | C, B | 275.62 | 944.82 |
| 3 | B, C | 316.66 | 1,488.67 | C, B | 236.30 | 835.97 | B, C | 459.37 | 837.17 |
| 4 | C, B | 292.18 | 990.46 | B, C | 169.49 | 929.46 | C, B | 158.52 | 964.44 |
| 5 | B, C | 238.59 | 1,082.00 | C, B | 110.84 | 975.45 | B, C | 178.18 | 1,059.86 |
| 6 | C, B | 299.44 | 878.74 | B, C | 332.67 | 976.68 | C, B | 231.76 | 868.48 |
| 7 | B, C | 371.40 | 936.83 | C, B | 281.72 | 1,049.64 | B, C | 399.75 | 916.33 |
| 8 | C, B | 295.26 | 858.18 | B, C | 108.24 | 828.09 | C, B | 290.34 | 940.15 |
| 9 | B, C | 297.65 | 827.83 | C, B | 228.75 | 1,196.44 | B, C | 295.76 | 941.82 |
| 10 | C, B | 174.16 | 1,128.74 | B, C | 298.38 | 793.45 | C, B | 112.70 | 889.69 |
| 11 | B, C | 232.77 | 981.49 | C, B | 278.11 | 971.51 | B, C | 276.27 | 935.67 |
| 12 | C, B | 151.13 | 987.45 | B, C | 249.51 | 996.84 | C, B | 156.47 | 858.53 |

</div>

## Appendix B. Reproduce the results

```powershell
npm ci; npm test
aws login --profile aws-luna-cs446 --region us-east-1
./scripts/deploy.ps1 -AccountId <account-id> -Benchmark
node scripts/verify-aws.mjs <site-url> <pool-id> <client-id> docs/results
python scripts/analyze.py          # summary.json and latency.png from the saved raw data
./scripts/deploy.ps1 -AccountId <account-id>    # disable bypass again for the demo
./scripts/teardown.ps1 -AccountId <account-id>  # after the presentation
```
