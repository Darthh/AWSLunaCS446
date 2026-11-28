# Luna Terminal | CS 446 AWS final project

Search a public company by name or ticker, read its SEC filings and annual fundamentals, save it to a private watchlist, and ask Luna a research question with source links.

- [Live class demo](https://d2i8setpdv1n1q.cloudfront.net/dashboard/cs446)
- [System design and experiment report](docs/REPORT.md)
- [System design and experiment report PDF](output/pdf/Patrick_Valdivia_CS446_Final_Project_Report.pdf)
- [Raw experiment results](docs/results/latency.csv) and [live AWS terminal verification](docs/results/terminal-smoke.json)

## Demo

1. Open Luna Terminal and choose **Research tools → Company filings → Sign in**. Cognito accounts are created by the project owner. For a newly provisioned account, choose **Forgot your password?**, receive the code by email, and set a password.
2. Search for **AAPL**. Open a filing link or inspect the annual revenue history.
3. Select **Save to watchlist**. Sign out and back in to show the saved ticker persists.
4. Choose **Ask Luna** with the suggested question, then follow a numbered source link to EDGAR.

The catalog includes eight example companies. The class build uses public issuer disclosures and annual fundamentals. Exchange price charts, market-wide sentiment, external news feeds, portfolio performance comparisons, and subscriptions are proposals for a later release.

## Source and data terms

Luna calls the SEC's public XBRL company facts and submissions APIs from Lambda. The APIs require no data key. The class build displays dated numeric facts and links to filings. It uses its declared application and contact in the request user agent, caps API traffic, and caches company responses for six hours. The SEC publishes public-information reuse guidance and limits automated access to 10 requests per second across the user's machines. [EDGAR API guide](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) · [SEC reuse and access policy](https://www.sec.gov/about/privacy-information) · [SEC fair-access FAQ](https://www.sec.gov/about/webmaster-frequently-asked-questions)

## Local development

```powershell
npm ci
npm run setup:terminal
npm test
npm start
```

Open [the original Luna chat](http://localhost:3000/dashboard/chat) or [Company filings](http://localhost:3000/dashboard/cs446). Localhost runs the imported Luna Next.js app with its original pages, fonts, themes, and navigation. Company filings is added under Research tools and uses the class AWS backend.

## AWS deployment

The PowerShell scripts use the AWS CLI v2 and Node.js 22 or newer. Obtain AWS CLI access for the intended account and pass its ID when running the script.

```powershell
aws login --profile aws-luna-cs446 --region us-east-1
./scripts/deploy.ps1 -AccountId YOUR_AWS_ACCOUNT_ID
```

The script packages Luna-LPL11 with OpenNext, uploads the terminal and research Lambda bundles to a private artifact bucket, deploys CloudFormation, and serves the original terminal's static assets from S3 through CloudFront. The authenticated class API uses the `us-east-1` Nova Micro foundation model.

To provision a demo user, install the development dependencies with `npm ci` and run `node scripts/provision-user.mjs POOL_ID OWNER_EMAIL` with the class AWS profile and region configured. Give the user the live site's reset instructions above. The initial password is generated in memory and never printed.

## Experiment

Deploy using `-Benchmark` for the measurement window. Run `npm ci` for the verification dependencies and set `AWS_PROFILE` and `AWS_REGION`. Use `node scripts/verify-aws.mjs SITE_URL POOL_ID CLIENT_ID` to create short-lived test users, run the live smoke checks, collect three alternating runs with both arms, and remove the test users. Run `python scripts/analyze.py` with Matplotlib installed to regenerate the summary and figure. Results in the repository are from the class AWS deployment.

Re-run the deployment without `-Benchmark` after collecting the experiment. The normal demo enables only standard cache behavior.

## After the demo

Keep the report and experiment files. Run `./scripts/teardown.ps1 -AccountId YOUR_AWS_ACCOUNT_ID` when the class demo is finished. It empties the site's S3 bucket, deletes the stack and waits for resource deletion, then removes the class artifact bucket. The account's existing AWS Budgets alerts sit outside this stack.

## Luna-LPL11 provenance

`lpl11/` was imported from [Darthh/Luna-LPL11-Hackathon](https://github.com/Darthh/Luna-LPL11-Hackathon) at `80a6abdfbfd9172a62ff240fe9f92058ae49f8ed`. It retains its MIT license, existing Next.js app, and workshop documentation. The class changes extend its navigation with Company filings and reuse the original OpenNext build for the independent class stack.
