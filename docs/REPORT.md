# Luna Terminal

CS 446 Final Project Report · Patrick Valdivia · Fall 2026

[Deployed live demo site](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446) · [GitHub code and README](https://github.com/Darthh/AWSLunaCS446)

## Summary

Luna Terminal is a website for researching public companies. You sign in, look up a company like Apple, save it to your own watchlist, and ask a question about its results. The answer comes with numbered links to the SEC filings it was built from, so you can check every number yourself.

I built it on AWS using only managed, pay per use services, so it costs almost nothing when nobody is using it. For my experiment, I tested whether caching SEC data in DynamoDB makes the slowest requests noticeably faster. It does. With the cache, the slow end of requests (p95) got **68% faster**, well past my 35% goal, and the cached request was faster in **all 36** head to head pairs.

## 1. System design

### 1.1 The problem

Researching a company usually means juggling several sites: one for filings, one for a watchlist, and a chatbot for questions. Chatbots often give confident answers with no source, which is a real problem when the answer is about money. Luna puts those steps in one place and ties every answer back to the original SEC filing.

It is meant for finance students, individual investors and small independent advisors. For the class demo I limited it to eight companies so the whole workflow is easy to test.

### 1.2 What the demo shows

1. **Sign in.** Choose **Login** in the lower left and create an account with your email. Amazon Cognito emails a 6 digit code to confirm the address is yours.
2. **Search.** Look up **AAPL**. You see Apple's yearly revenue and dated links to its 10-K annual reports on the SEC's EDGAR site.
3. **Save.** Add Apple to your watchlist. Saving it twice still leaves one entry. It is still there after you sign out and back in, and another account can't see it.
4. **Ask.** Choose **Ask Luna** and use the suggested question about the latest annual results. A short answer comes back with numbered citations, and each number links to the filing it came from.

### 1.3 How it works

![Architecture: the browser reaches CloudFront, which serves files from a private S3 bucket and forwards API calls to API Gateway. API Gateway checks the Cognito token and calls the research Lambda, which uses DynamoDB, SEC EDGAR, Bedrock and CloudWatch. A second Lambda serves the website's pages.](architecture.png)

Here is what happens when you search for a company:

1. Your browser loads the site from **CloudFront**, AWS's content delivery network. The files sit in a private **S3** bucket that only CloudFront can read.
2. When you sign in, **Cognito** gives your browser an access token that expires after one hour. It works like a temporary ID badge.
3. Your search goes to **API Gateway** along with that token. API Gateway checks the token before any code runs, and the **Lambda** function checks it a second time. Lambda takes your user ID from the token itself, so nobody can pretend to be someone else by editing a request.
4. Lambda looks in **DynamoDB** first. If the company's data is already cached, it returns it right away. If not, it downloads the company's filing list and financial data from **SEC EDGAR**, cleans it up, saves it for six hours, and returns it.
5. When you ask a question, Lambda first checks that you haven't used up your daily AI allowance. Then it sends the SEC facts to **Amazon Nova Micro** on Bedrock. Lambda adds the source links itself, so every link points to a real filing.
6. Every request leaves one log line in **CloudWatch** with its status, timing and whether the cache was used. That made debugging much easier.

### 1.4 Why I chose each AWS service

| Service | What it does in Luna | Why I picked it |
| --- | --- | --- |
| CloudFront and S3 | Serves the website over HTTPS from one address | S3 stores files cheaply, and CloudFront adds HTTPS and speed. The bucket stays private, so the files can only be reached through CloudFront. |
| Cognito | Accounts, sign in, email codes and password reset | Free for the first 10,000 users a month. Writing my own login system would mean storing passwords myself, which is risky. |
| API Gateway (HTTP API) | The API's front door: checks tokens and limits request rate | It checks the sign in token for me and costs $1 per million requests, less than a third of the older REST API option. |
| Lambda | Runs the research code and the website's pages | It only runs, and only bills, when someone uses it. A server (EC2) would bill every hour, even though a class demo sits idle most of the time. |
| DynamoDB (on demand) | Watchlists, the six hour cache and daily AI counters | Fast lookups by key, automatic deletion of old cache entries, and no hourly charge. A regular database (RDS) would bill by the hour. |
| Bedrock (Nova Micro) | Writes the short answer from SEC facts | A very cheap model ($0.035 per million input tokens) with no API key to manage. Hosting my own model on a GPU would cost far more. |
| CloudWatch | A log line for every request, kept 7 days | Built into Lambda. Keeping logs only a week makes them nearly free. |
| CloudFormation | One file ([infra/template.yml](https://github.com/Darthh/AWSLunaCS446/blob/main/infra/template.yml)) that creates every resource | I can rebuild the whole system with one command and delete it with one command. |
| Budgets | Email alerts on a $1 monthly budget and a $5 class budget | They warn me early if something starts costing money. They sit outside the stack, so they keep working after teardown. |

The chat page that came with the original terminal also uses Claude Sonnet 4.6 and GPT-OSS 120B through Bedrock, plus AgentCore Web Search for current news. It isn't part of the graded workflow, but it shares the same daily AI limits.

### 1.5 Keeping it secure

I designed security by asking what the worst thing someone could do with the site is, and closing each door:

- **Use the API without signing in.** API Gateway rejects any request without a valid token. Lambda only accepts access tokens, which expire after an hour.
- **Read someone else's watchlist.** Each watchlist entry is stored under its owner's user ID, taken from their token. My end to end test confirmed that a second account couldn't see the first account's list.
- **Misuse the code's permissions.** Each Lambda function can only touch what it needs. The research function can use one DynamoDB table, write to its own logs, and call one AI model. Nothing else.
- **Download files straight from S3.** The bucket is private. Only CloudFront can read it.
- **Flood the API.** Research requests are limited to 2 per second.

### 1.6 Where the data comes from

All company data comes from the SEC's free EDGAR API. I chose it because the SEC allows reuse of this public data and spells out its rules: at most 10 requests per second, and identify yourself in each request. Luna sends its name and a contact email with every request, makes at most two SEC calls per lookup, and caches results for six hours so the same company isn't downloaded over and over. [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC fair access](https://www.sec.gov/about/webmaster-frequently-asked-questions) · [SEC reuse policy](https://www.sec.gov/about/privacy-information)

## 2. Keeping the cost low

### 2.1 Built in limits

Pay per use is only cheap if usage can't run away, so these limits are built into the stack:

| Limit | Setting | Why it matters |
| --- | --- | --- |
| Research cache | Each company cached for 6 hours | Repeat lookups skip the SEC and finish faster |
| Rate limit | 2 research requests per second | Stops floods and keeps Luna within the SEC's rules |
| AI per user | 5 answers per user per day | One account can't run up the bill |
| AI overall | 30 AI calls per day for the whole site | Caps total model cost, however many accounts exist |
| Answer length | 360 output tokens at most, 12 second timeout | Stops long, expensive answers |
| Web search | 130 searches per day, news cached for 6 hours | Stays inside AWS's 5,000 free searches a month |
| Logs | Deleted after 7 days | Log storage doesn't pile up |
| Budget alerts | $1 monthly budget and $5 class budget | I get an email before spending becomes a surprise |

### 2.2 What it actually costs

**One answer.** A recorded Ask Luna answer used 508 input tokens and 183 output tokens. That costs about **$0.000043**, less than a hundredth of a cent.

**The class site as it runs today.** The site allows at most 30 AI calls a day. If they all went to Nova Micro, that would be about **4 cents a month**. The worst case is the chat page using Claude Sonnet 4.6 at the cap every single day. At roughly $3.30 and $16.50 per million input and output tokens, and about 4,000 input and 600 output tokens per call, that would be about **$21 a month**. It would trip my $1 budget alert within the first few days, so I would know right away. Web search at its cap is about 4,030 searches a month, under the free 5,000. Everything else stays inside the free tiers at class traffic levels.

**If 10,000 people used it.** I estimated a month in which each person makes 20 searches and 4 watchlist changes, asks 5 questions and loads 10 pages, with 90% of lookups served from the cache. I assumed Lambda takes 0.2 seconds on a cache hit, 1 second on a miss, 3 seconds for an answer and 0.8 seconds for a page.

| Service | Usage per month | Cost per month |
| --- | --- | ---: |
| Cognito | 10,000 users | $0.00 (free tier) |
| API Gateway | 390,000 requests | $0.39 |
| Lambda | 390,000 requests, 132,500 GB-seconds | $1.85 ($0.00 within the free tier) |
| DynamoDB | 320,000 reads and 240,000 writes | $0.19 |
| Bedrock Nova Micro | 50,000 answers | $2.17 |
| CloudWatch Logs | about 0.8 GB | $0.39 |
| S3 and CloudFront | under 1 GB stored, under 1 TB sent | $0.02 |
| **Total** | | **about $5.00 (about $3.16 with Lambda's free tier)** |

The estimate showed me where the real risk is. Web search is the expensive part: if each of those 10,000 users ran 5 searches, the 45,000 searches beyond the free 5,000 would cost about **$315 a month**. That is more than everything else combined, and it's why web search is capped in the class version.

**Prices I used (us-east-1).** API Gateway HTTP API, $1.00 per million requests. Lambda (arm64), $0.20 per million requests plus $0.0000133334 per GB-second, with 1 million requests and 400,000 GB-seconds free each month. DynamoDB on demand, $0.125 per million reads and $0.625 per million writes. Nova Micro, $0.035 per million input tokens and $0.14 per million output tokens. AgentCore Web Search, 5,000 free queries a month, then $7 per 1,000. Cognito Lite, free for the first 10,000 monthly users. S3, $0.023 per GB-month. CloudFront, 1 TB and 10 million requests free each month. CloudWatch Logs, $0.50 per GB. [Bedrock](https://aws.amazon.com/bedrock/pricing/) · [Lambda](https://aws.amazon.com/lambda/pricing/) · [Cognito](https://aws.amazon.com/cognito/pricing/) · [AgentCore](https://aws.amazon.com/bedrock/agentcore/pricing/) · [API Gateway](https://aws.amazon.com/api-gateway/pricing/) · [DynamoDB](https://aws.amazon.com/dynamodb/pricing/on demand/)

### 2.3 Tearing it down

The project has to be removed after the demo, so I planned for that from the start: every class resource lives in one CloudFormation stack. After my presentation video is recorded, I will run:

```powershell
aws login --profile aws-luna-cs446 --region us-east-1
./scripts/teardown.ps1 -AccountId <account-id>
```

The [teardown script](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/teardown.ps1) checks that it is pointed at the right AWS account and empties the website bucket. It deletes the `aws-luna-cs446` stack, waits until AWS confirms it is gone, and deletes the separate bucket that held deployment files. To double check, `aws cloudformation describe-stacks --stack-name aws-luna-cs446` should say the stack doesn't exist. I am keeping the budget alerts on so the account stays watched, and the report, data and code stay on GitHub.

**Status:** the site stays up for the demo video, and teardown happens right after it is recorded.

## 3. Proof that the demo works

| Check | Result |
| --- | --- |
| Full AWS test (Nov 28, 2026) | All 8 checks passed. The site loads, requests without signing in are blocked, the wrong kind of token is rejected, two separate users can sign in, AAPL search works with live SEC data, saving twice makes one private watchlist entry, and Ask Luna answers with SEC citations. [Results file](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/terminal-smoke.json) |
| Sample answer | Apple's revenue was about $478.8 billion for fiscal 2026, up from $416.2 billion the year before, citing the [10-K filed Nov 3, 2026](https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.htm) |
| Unit tests (Dec 11, 2026) | 4 of 4 pass: sign in required, watchlists kept separate, cached and fresh data identical, answers carry citations |
| Live check (Dec 11, 2026) | The site and chat pages load. A request without signing in is blocked (HTTP 401). |
| Demo settings | The cache skipping test mode is off, so normal users can't bypass the cache |

## 4. Experiment

### 4.1 Hypothesis

The whole point of the cache is speed, so I wanted to know whether it helps the requests people notice most: the slow ones.

**Hypothesis: for repeated AAPL lookups on the live site, using the DynamoDB cache makes the p95 response time at least 35% faster than fetching the same data straight from the SEC.**

p95 is the time that 95% of requests beat, so it measures the slow end. I picked 35% before measuring. Skipping two SEC downloads should save at least a third of the slow request time. If it didn't, the cache wouldn't be worth the extra code. The hypothesis fails if the reduction comes in under 35%, which could happen if most of the time were spent somewhere else, such as the network or Lambda itself.

I calculated the reduction as 100 × (1 − cached p95 ÷ bypass p95), using all 36 requests in each group.

### 4.2 Design

I compared two versions of the same request:

| Variable | What it was |
| --- | --- |
| Independent (what I changed) | **Cache mode.** *Cached* reads the saved copy from DynamoDB. *Bypass* skips the cache and downloads from the SEC every time. Bypass is the comparison group. |
| Dependent (what I measured) | Time in milliseconds from sending the request until the whole response arrived, reported as p50 (the median) and p95. |
| Controlled (kept the same) | Same company (AAPL), website address and region (us-east-1). Same deployed code and Lambda settings (256 MB, arm64, Node.js 22). Same laptop, Node.js v24.16.0 process and test account. One request at a time, a 550 ms pause between requests, a 28 second timeout, and caching turned off in the client and in CloudFront for API calls. |

**A fair comparison.** I sent requests in pairs, one cached and one bypass, back to back, so both saw the same network conditions. I alternated which one went first, and flipped the starting order between runs, so neither group got a head start. Appendix A lists the order of every pair.

**Three runs.** I repeated the test three times, each with its own warmup, to make sure the result wasn't a one time fluke. That makes 3 runs × 12 pairs × 2 requests = 72 timed requests.

### 4.3 How I collected the data

Anyone can repeat this with the repository's scripts. Appendix B walks through every command. In short:

1. **Turn on test mode.** `./scripts/deploy.ps1 -AccountId <id> -Benchmark` deploys the stack with a switch that lets a signed in tester add `?cache=bypass` to a request. Normal users never have this.
2. **Create a test user.** `node scripts/verify-aws.mjs <site> <pool> <client> docs/results` creates a temporary Cognito user, signs in, runs the [benchmark script](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/benchmark.mjs), and deletes the user at the end.
3. **Warm up.** Before each run, the script sends two untimed requests. The second must come back as a cache hit, or the run stops. This guarantees the "cached" group really is cached.
4. **Send the pairs.** The script sends 12 pairs per run to `GET /api/class-research/research/AAPL`, one normal and one with `?cache=bypass`, alternating which goes first. It pauses 550 ms after each response, which keeps the load under the 2 per second limit.
5. **Time each request.** The timer (`performance.now()`) starts right before the request is sent and stops after the full response has been read. Every request carries the sign in token and a header that turns off caching, and gives up after 28 seconds. Any failure would be recorded, not thrown away.
6. **Check every response.** Each one must be HTTP 200 with the right label, HIT or BYPASS. I also fingerprinted each response with a SHA-256 hash, after sorting its fields and removing the timestamp, to prove both groups returned exactly the same data. A practice run showed that the two paths list fields in a different order, which is why the fields are sorted first.
7. **Save and analyze.** Results go to [latency.json](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/latency.json) and [latency.csv](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/latency.csv). `python scripts/analyze.py` stops with an error if any request failed, any response differed or any run is incomplete. Otherwise it writes [summary.json](https://github.com/Darthh/AWSLunaCS446/blob/main/docs/results/summary.json) and the chart.
8. **Turn test mode off.** Redeploy without `-Benchmark`.

The measurement started on Nov 28, 2026 at 02:48 UTC, from my Windows laptop over the public internet. Each request went through CloudFront, API Gateway and the research Lambda to DynamoDB, and bypass requests also went on to SEC EDGAR.

### 4.4 The data

All 72 requests succeeded, with the right label and identical data. There were no failures and no timeouts. The table summarizes each group in each run, and Appendix A lists every request.

| Run | Group | n | min | p25 | p50 | p75 | p95 | max |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Cached | 12 | 151.13 | 218.12 | 285.65 | 298.10 | 341.29 | 371.40 |
| 1 | Bypass | 12 | 827.83 | 915.09 | 984.47 | 1,093.68 | 1,316.95 | 1,488.67 |
| 2 | Cached | 12 | 108.24 | 209.41 | 242.91 | 281.81 | 313.81 | 332.67 |
| 2 | Bypass | 12 | 793.45 | 898.64 | 973.48 | 981.72 | 1,115.70 | 1,196.44 |
| 3 | Cached | 12 | 112.70 | 173.26 | 275.94 | 294.98 | 426.58 | 459.37 |
| 3 | Bypass | 12 | 837.17 | 884.39 | 926.54 | 942.57 | 1,007.38 | 1,059.86 |
| All | Cached | 36 | 108.24 | 177.17 | 275.94 | 295.38 | 378.49 | 459.37 |
| All | Bypass | 36 | 793.45 | 886.95 | 940.99 | 988.20 | 1,181.45 | 1,488.67 |

All times are in milliseconds. Percentiles use inclusive linear interpolation.

### 4.5 Analysis

I looked at the results four ways, because a single number can be misleading.

**1. Percentiles (the main test).**

| Run | Cached p50 | Cached p95 | Bypass p50 | Bypass p95 | p95 reduction | Meets 35%? |
| --- | ---: | ---: | ---: | ---: | ---: | :---: |
| 1 | 285.65 | 341.29 | 984.47 | 1,316.95 | 74.08% | Yes |
| 2 | 242.91 | 313.81 | 973.48 | 1,115.70 | 71.87% | Yes |
| 3 | 275.94 | 426.58 | 926.54 | 1,007.38 | 57.65% | Yes |
| **All runs** | **275.94** | **378.49** | **940.99** | **1,181.45** | **67.96%** | **Yes** |

The cache cut p95 by 67.96% overall and passed 35% in every run. The median fell by 70.7%, from 941 ms to 276 ms, so typical requests got faster too, not only the slow ones.

![Panel A shows every request by run and group, with its median. Panel B shows p50 and p95 for each run. Panel C shows the saving in each pair (bypass minus cached), with the run median.](results/latency.png)

**2. The spread (panels A and B).** The two groups don't overlap at all: the slowest cached request (459 ms) was still faster than the fastest bypass request (793 ms). Bypass times varied more, from 793 to 1,489 ms against 108 to 459 ms for cached. That makes sense, because bypass depends on how fast the SEC responds at that moment.

**3. Head to head pairs (panel C).** In all 36 pairs, the cached request was faster. The median saving was 696 ms (724, 734 and 655 ms in runs 1 to 3), and the smallest saving in any pair was 378 ms. If the cache made no difference, winning 36 out of 36 would be like flipping heads 36 times in a row. A sign test puts the chance of that at about 3 in 100 billion (p ≈ 2.9 × 10⁻¹¹).

**4. How sure am I about 68%?** A bootstrap resamples my own data 10,000 times to see how much the result could move. It puts the reduction between **59.7% and 77.0%** with 95% confidence. Even the low end is far above 35%.

The [analysis script](https://github.com/Darthh/AWSLunaCS446/blob/main/scripts/analyze.py) uses medians, percentiles and paired differences rather than averages, because a few slow requests can pull an average around.

### 4.6 What it means

**Conclusion: supported.** The cache cut p95 latency by 67.96%, nearly double my 35% target, and every run passed on its own (74.08%, 71.87% and 57.65%).

**Why it worked.** Both groups took exactly the same path: my laptop, CloudFront, API Gateway and Lambda. The only difference was inside Lambda, which did either one quick DynamoDB read or two downloads from the SEC. Those are the filing list and the financial data, and the financial data is a large file for a company Apple's size. The savings of about 650 to 730 ms per run match the time those two downloads take. Cached requests still took about 276 ms, which is the shared trip through the internet and AWS. That shared part is why the improvement is 68% and not close to 100%.

**Why it matters.** Users wait about 0.7 seconds less on every repeat lookup, and Luna sends the SEC far fewer requests, which keeps it well within the SEC's fair use rules.

**Why run 3 was lower.** Run 3 improved by "only" 57.65%. Two of its cached requests happened to be slower (459 and 400 ms), and the SEC happened to be fastest during that run. The SEC's p95 dropped from run to run, which points to changing conditions at the SEC or on the network, not a change in Luna. Even this run beat the target by about 23 points.

**Limits and threats to validity.** This test shows a lot, but not everything:

- *Conditions.* I ran everything from one laptop, one request at a time, within a few minutes on one evening. Pairing and alternating the order help with this but don't remove it. Lambda was already warm, so cold starts aren't included.
- *What I measured.* The times include the internet trip to AWS. That adds noise, but it is what a real user feels. I measured the research API only, not page loading or how long AI answers take.
- *Real world use.* I tested one company with a large filing, one AWS region and a warm cache. Real traffic mixes cache hits and misses, so the real speedup depends on how often a company is already cached. A rarely viewed company would benefit less. Smaller companies, many users at once, or other regions could all give different results.
- *Small samples.* With 12 requests per group in each run, a run's p95 depends on its two slowest requests. That's why I also combined the runs and used the paired comparison and the bootstrap.

**What would change my mind.** The low end of the bootstrap range (59.7%) is still about 25 points above the target. The result would flip only if the SEC became much faster, or the shared part of the trip became much slower. Next I would test cold caches, more companies of different sizes, several users at once, and a second region.

## 5. What changed from my proposal

| Proposal | What I built | Why |
| --- | --- | --- |
| Stock charts, sentiment, news, portfolio comparison and watchlists | One complete path: sign in, search, save and a cited answer, for eight companies. The imported terminal still has a chat page and some research pages, but they aren't part of the graded workflow. | The feedback on my proposal said to pick the demo path first. One path that fully works and can be measured beats many half finished features. |
| "Market data integrations," with no source named | SEC EDGAR filings and financial data | The feedback asked me to check data terms. The SEC's data is free, documented and allowed to be reused. |
| Sign in mentioned only in the demo | Amazon Cognito accounts with email verification, and token checks in both API Gateway and Lambda | The feedback asked for Cognito. It also gives each watchlist an owner the system can trust. |
| S3, CloudFront, API Gateway, Lambda, DynamoDB, Bedrock, CloudWatch | All built as planned, in one CloudFormation template. A second Lambda serves the website's pages. | I reused the interface from my earlier Luna Terminal project (MIT license) instead of rebuilding it. |
| Cache requests, limit AI calls, keep the budget alert, remove everything after the demo | All done, plus rate limits, web search caps, short log retention and a teardown script | The cache ended up being the subject of my experiment. |
| A paid subscription with higher AI limits | Not built | Out of scope for the class. Limits are already stored per user, so a paid tier could raise them later. |
| (not in the proposal) | AgentCore Web Search in the chat page, with up to six numbered sources | Gives chat answers current sources, within the free 5,000 searches a month. |

## 6. Code and README

All the code is at [github.com/Darthh/AWSLunaCS446](https://github.com/Darthh/AWSLunaCS446). The repository is public, so anyone can read the code, data and README without signing in. The [README](https://github.com/Darthh/AWSLunaCS446#readme) explains what Luna does, the architecture, a demo walkthrough, the data sources and cost limits, the experiment, and how to run, deploy, reproduce and tear down the project.

| Folder | What's in it |
| --- | --- |
| `src/` | The research Lambda: sign in checks, SEC downloads, the cache, watchlists, AI limits and answers |
| `infra/template.yml` | The CloudFormation template for every class AWS resource |
| `scripts/` | Deploy, teardown, test users, end to end test, benchmark and analysis |
| `test/` | Unit tests for sign in checks, separate watchlists, the cache and citations |
| `docs/` | This report, the architecture diagram, and the raw and analyzed experiment data |
| `terminal/` | The Luna Terminal website I reused from my earlier project, with the class sign in and research page added (MIT license) |

## 7. AI use disclosure

Anthropic Claude Code helped with debugging and guidance while I built the system. It also helped organize, word and format this report and the presentation slides, and added the spread table, sign test and bootstrap to my analysis script. All measurements come from the deployed AWS stack and can be reproduced from the saved raw data. Inside the app, Amazon Nova Micro writes each answer from the SEC data the backend retrieved, and the page shows the source links next to it.


## Appendix A. Every timed request

Times are in milliseconds. "Order" shows which request in the pair went first (C = cached, B = bypass). Every request returned HTTP 200 with the expected HIT or BYPASS label and the same data fingerprint (`942ddcd4…c54702`).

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

This is a step by step guide. Part 1 checks the code and rebuilds my analysis from the saved data, and needs no AWS account. Part 2 reruns the whole experiment on your own AWS account. Run every command in PowerShell from the repository folder.

**What you need**

- Git, to download the code.
- Node.js 22 or newer. Check with `node --version`.
- Python 3 with Matplotlib. Install it with `pip install matplotlib`.
- For Part 2 only: AWS CLI v2, and an AWS account in us-east-1 that can create CloudFormation, Lambda, DynamoDB, Cognito, S3 and CloudFront resources and call Amazon Nova Micro on Bedrock.

### Part 1. Check the code and rebuild the analysis

**Step 1. Download the code.**

```powershell
git clone https://github.com/Darthh/AWSLunaCS446.git
cd AWSLunaCS446
```

**Step 2. Install the packages.**

```powershell
npm ci
```

**Step 3. Run the unit tests.** You should see 4 tests pass: sign in required, watchlists kept separate, cached and fresh data identical, and answers carry citations.

```powershell
npm test
```

**Step 4. Rebuild the statistics and the chart.** The script reads my raw timings in `docs/results/latency.json`. It writes `docs/results/summary.json` and `docs/results/latency.png`. The numbers in `summary.json` should match the tables in sections 4.4 and 4.5, including the 67.96% p95 reduction.

```powershell
python scripts/analyze.py
```

### Part 2. Rerun the experiment on AWS

**Step 5. Sign in to AWS.** `aws login` opens your browser so you can sign in. Then set the profile and region for this PowerShell window, so the scripts in later steps use the same account.

```powershell
aws login --profile aws-luna-cs446 --region us-east-1
$env:AWS_PROFILE = "aws-luna-cs446"
$env:AWS_REGION = "us-east-1"
```

If you use a different profile name, use it in all three lines and add `-Profile <your-profile>` to the deploy and teardown commands below. If PowerShell refuses to run the scripts, run `Set-ExecutionPolicy -Scope Process Bypass` first. That only lasts for this window.

**Step 6. Find your 12 digit AWS account ID.** The deploy and teardown scripts check it so they never touch the wrong account.

```powershell
aws sts get-caller-identity --query Account --output text
```

**Step 7. Deploy the stack with test mode on.** This builds the website, uploads the code and creates every resource from `infra/template.yml`. It can take several minutes. `-Benchmark` turns on the switch that lets a signed in tester add `?cache=bypass` to a request. When it finishes, it prints the website address.

```powershell
./scripts/deploy.ps1 -AccountId <account-id> -Benchmark
```

**Step 8. Look up the stack's outputs.** Each output has an OutputKey and an OutputValue. Write down the values for `Website`, `UserPoolId` and `CognitoClientId`.

```powershell
aws cloudformation describe-stacks --stack-name aws-luna-cs446 --query "Stacks[0].Outputs"
```

**Step 9. Run the end to end test and the benchmark.** Put the three values from Step 8 in place of the placeholders. The script creates a temporary Cognito test user, signs in and runs the 8 end to end checks from section 3. It then runs 3 runs of 12 cached and bypass pairs, with the warmup and checks from section 4.3, and deletes the test user at the end. It saves the timings to `docs/results/latency.json` and `docs/results/latency.csv`, replacing my saved data. When everything works, it ends with "Live benchmark passed: 72 observations and identical filing data."

```powershell
node scripts/verify-aws.mjs <Website> <UserPoolId> <CognitoClientId> docs/results
```

**Step 10. Analyze your new data.** This is the same script as Step 4, now reading your timings. Open `docs/results/summary.json` to see your p95 reduction and whether it meets 35%, and `docs/results/latency.png` for the chart. Your exact numbers will differ from mine, because the network and the SEC's speed change from day to day. If any request failed or any response differed, the script stops with an error instead of writing results.

```powershell
python scripts/analyze.py
```

**Step 11. Turn test mode off.** Deploy again without `-Benchmark`, so normal users can't skip the cache.

```powershell
./scripts/deploy.ps1 -AccountId <account-id>
```

**Step 12. Tear everything down.** The script checks the account, empties the website bucket, deletes the stack, waits until AWS confirms it is gone and deletes the deployment bucket. To confirm, the second command should fail with a message that the stack does not exist.

```powershell
./scripts/teardown.ps1 -AccountId <account-id>
aws cloudformation describe-stacks --stack-name aws-luna-cs446
```
