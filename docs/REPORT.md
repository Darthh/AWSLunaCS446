# Luna Terminal

CS 446 Final Project Report · Patrick Valdivia · Fall 2026

## 1. System design

Luna Terminal is a financial research workspace. The class demo follows one task from start to finish. Sign in, search for Apple (AAPL), open its historical annual revenue and SEC filings, save it to a private watchlist, and ask Luna how reported annual results changed. The answer appears with numbered source links. The company catalog covers eight issuers.

[Class deployment](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446) · [Project repository and README](https://github.com/Darthh/AWSLunaCS446) · [Inherited Luna-LPL11 source](https://github.com/Darthh/Luna-LPL11-Hackathon)

![Architecture showing the browser, CloudFront and S3, Cognito sign-in, API Gateway, Lambda, DynamoDB, SEC EDGAR, Bedrock, and CloudWatch](architecture.png)

### Service decisions

| Service | Role and rationale |
| --- | --- |
| S3 and CloudFront | Private S3 stores web assets. CloudFront serves the HTTPS site and forwards uncached authenticated API traffic. Origin access control keeps the asset bucket private. |
| Cognito | Invite-only email sign-in and recovery. The browser uses authorization code flow with PKCE and a state check. API Gateway validates the issuer, audience, and token validity. Lambda requires an access token. |
| API Gateway and Lambda | An HTTP API routes the existing Next.js terminal to an OpenNext Lambda. A separate, authenticated Lambda handles company search, EDGAR retrieval, watchlists, and AI with usage-based compute. |
| DynamoDB | On-demand storage fits small key-based reads and writes. Watchlists use Cognito subject IDs. Research responses expire after six hours, and transactional counters cap AI use across users. |
| Amazon Bedrock | Nova Micro generates a short answer from the selected issuer's retrieved SEC evidence using an IAM role. Luna attaches links directly from the evidence. |
| CloudWatch and CloudFormation | CloudWatch logs status, request ID, latency, cache outcome, and AI token counts with seven-day retention. CloudFormation reproduces the deployment and groups resources for removal. |

<!-- pagebreak -->

## 2. Data access, cost, and demo evidence

### Data policy

The research service accesses the SEC EDGAR public XBRL company facts and submissions APIs without an API key. SEC guidance permits reuse of public information and sets a maximum of 10 automated requests per second across machines. Luna sends its application name and a contact address in its user agent, fetches at most two SEC resources per research miss, throttles class API traffic, and caches normalized facts. The demo shows structured facts and links to issuer filings. The links preserve the filing date and source.

[SEC EDGAR API documentation](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC public-information and fair-access policy](https://www.sec.gov/about/privacy-information) · [SEC webmaster FAQ](https://www.sec.gov/about/webmaster-frequently-asked-questions)

### Cost controls and cleanup

S3, the HTTP API, Lambda, DynamoDB on-demand reads and writes, and Bedrock inference are metered. The class build limits requests to two per second with a burst of two for the research API. It allows five AI calls per account per UTC day and 30 across the entire stack. A call can output up to 360 tokens and has a 12-second model deadline. One measured answer used 508 input and 183 output tokens, about $0.000043 at the documented Nova Micro example rates. Actual charges also include the other AWS services and depend on regional pricing and usage.

The AWS account already has a $1 monthly budget with two actual-spend notifications and a forecast notification, plus the separate $5 class lab budget. Both were verified and left active. The budget notifications provide visibility into spending.

After the class demo, retain the report, raw experiment data and evidence. The teardown script empties the class website bucket, deletes the CloudFormation stack, waits for AWS to confirm deletion, and removes the class packaging bucket. The stack is active for the demonstration and teardown is pending.

[Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/) · [AWS Nova Micro example rates](https://aws.amazon.com/blogs/machine-learning/effective-cost-optimization-strategies-for-amazon-bedrock/) · [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/)

### Working demo evidence

The live smoke check verified CloudFront delivery, API authentication, two Cognito identities, AAPL search, live EDGAR retrieval, and a Bedrock response with citations. Saving AAPL twice produced one entry. It persisted after reauthentication, remained private to that account, and could be removed. Nova Micro reported approximately $478.8 billion in revenue for the year ended September 26, 2026, compared with $416.2 billion for the previous year. A second smoke check passed through the deployed original terminal and confirmed that benchmark bypass was disabled for the demo.

[Live terminal smoke evidence](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/terminal-smoke.json) · [Apple fiscal 2026 Form 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm)

<!-- pagebreak -->

## 3. Experiment design and data collection

**Hypothesis.** For repeated AAPL research requests through the deployed AWS endpoint, a warm DynamoDB research cache lowers pooled client p95 latency by at least **35%** versus fetching the same data directly from SEC EDGAR.

| Variable | Definition |
| --- | --- |
| Independent | Cache mode. Cached uses a warm DynamoDB lookup. Bypass skips DynamoDB research cache reads and writes and fetches directly from the same EDGAR endpoints. |
| Dependent | Client elapsed milliseconds, from dispatch to receiving the complete HTTP response body. Secondary observations are status, cache marker, request ID and canonical payload hash. |
| Controlled | Same AAPL query, AWS deployment and region, CloudFront URL, machine and Node process, authenticated account, request cadence, and response schema. CDN caching was disabled for API requests. |

### Reproduction procedure

1. Deploy the stack with benchmarking enabled, then use an authorized test account. Run the repository's verification and benchmark script from the same client for all requests. The measurement used Node v24.16.0, one sequential client and the AWS deployment in us-east-1.
2. For each of three runs, make two unmeasured warm-up requests to establish the connection and confirm a DynamoDB hit. Then send 12 request pairs. Each pair has a cached request and a bypass request. Alternate their ordering by pair and invert the first order on successive runs.
3. Wait 550 ms between completed requests and the next dispatch. Use a bearer access token and no-store. Record elapsed time using performance.now(). Read the body before stopping the clock. Record HTTP failures and timeouts in the same dataset.
4. Validate HTTP 200 and the expected HIT or BYPASS marker. Compare SHA-256 across both arms after sorting JSON object keys and removing the retrieval timestamp. A pilot exposed different raw key order in the DynamoDB and upstream objects. The final three runs used the corrected comparison.
5. Compute p50 as the median and p95 with inclusive linear interpolation, both per run and pooled by arm. Calculate percentage p95 improvement as 100 × (1 − cached p95 / bypass p95). Compare paired latency differences as a second analysis.

### Data collected

The final dataset contains 72 observations, 36 per arm, with 12 per arm in each run. All returned HTTP 200, had the expected cache marker and matched the canonical filing payload. The CSV records each observation individually. The JSON adds the measurement start time, runtime, ticker, and pacing.

[Raw CSV](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/latency.csv) · [Measurement script](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/benchmark.mjs)

<!-- pagebreak -->

## 4. Results and interpretation

| Run | n per arm | Cached p50 (ms) | Cached p95 (ms) | Bypass p50 (ms) | Bypass p95 (ms) | p95 reduction |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 12 | 285.65 | 341.29 | 984.47 | 1,316.95 | 74.08% |
| 2 | 12 | 242.91 | 313.81 | 973.48 | 1,115.70 | 71.87% |
| 3 | 12 | 275.94 | 426.58 | 926.54 | 1,007.38 | 57.65% |
| Pooled | 36 | 275.94 | 378.49 | 940.99 | 1,181.45 | 67.96% |

![Per-request latency and run-to-run p50 and p95 comparisons for the cached and bypass arms](results/latency.png)

**Conclusion.** The hypothesis was supported under the measured conditions. Pooled p95 improved by 67.96%, above the 35% threshold, and all three runs exceeded that threshold individually. Cached requests were faster in 36 of 36 pairs, with a median saving of 695.84 ms. A warm lookup avoids both SEC HTTP calls, which is a plausible explanation for the result. Bypass latency also varied between runs, so the pooled result reflects the particular network and provider conditions of this experiment.

**Limits.** This was one ticker, one region, one client, low concurrency, and three runs in a short window. Twelve observations per arm per run make tail percentiles sensitive to a few requests. The study covers warm-cache research calls. A real workload includes cache misses, cold starts, and different SEC response sizes. The benchmark targeted the research endpoint directly and excludes the terminal proxy, page rendering, and AI generation. A longer multi-ticker and multi-region study could measure whether the same reduction holds at higher traffic.

## 5. Changes from the proposal and AI disclosure

The class build adds Cognito, fixes the demonstration sequence around company search, a private watchlist, and a sourced answer, and uses SEC fundamentals and issuer filings. Real-time price charts, market-wide sentiment, publisher news, portfolio performance comparisons, and subscriptions remain future work for the class deployment. The prior Luna-LPL11 source, including its terminal interface and existing research pages, is included with its MIT license. Company filings is an added route in that interface.

OpenAI Codex assisted with code, infrastructure, verification, statistical analysis, and drafting and formatting this report. The measurements were collected from the AWS deployment. Amazon Bedrock Nova Micro generates the application's research answer from dated SEC evidence, and the interface displays the source links.
