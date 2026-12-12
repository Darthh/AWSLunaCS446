# Luna Terminal: 8-minute demo script

CS 446 Final Project Presentation · Patrick Valdivia · solo video, 8 minutes maximum

This script runs about **7:50**, leaving a short buffer under the 8-minute limit. It follows the 9-slide deck. Each block says what to **show** on screen and what to **say**. Read the "Say" lines in your own words. Speaking naturally matters more than hitting every word.

## Before you hit record

- **Slides:** open the deck in full-screen or presenter mode, on slide 1.
- **Browser tab 1:** the class site at `d2i8setpdv1n1q.cloudfront.net/dashboard/cs446`, signed out.
- **Browser tab 2:** the AWS console, signed in, with three tabs ready:
  1. CloudFormation, showing the `aws-luna-cs446` stack's Resources tab.
  2. DynamoDB, showing the class table's items.
  3. CloudWatch, showing the research Lambda's log group.
- **Account:** have a test account already verified, so sign-in is quick. You will only show the sign-up screen, not finish it.
- **Watchlist:** remove AAPL from the watchlist beforehand, so saving it is fresh on camera.
- **Recording:** record your screen and voice together (Teams, OBS, PowerPoint's Record, or Windows Game Bar with Win+Alt+R). Do one practice run with a timer.

## Timeline at a glance

| Time | Section | Screen |
| --- | --- | --- |
| 0:00 – 0:20 | Introduction | Slide 1 |
| 0:20 – 0:55 | The problem | Slide 2 |
| 0:55 – 1:15 | The solution | Slide 3 |
| 1:15 – 2:15 | How it's built on AWS | Slide 4 |
| 2:15 – 2:45 | Safe and cheap | Slide 5 |
| 2:45 – 2:55 | Demo intro | Slide 6 |
| 2:55 – 5:05 | **Live demo:** Cognito sign-in, search, watchlist, AI answer | Luna site |
| 5:05 – 5:40 | AWS console walkthrough | AWS console |
| 5:40 – 6:15 | Experiment | Slide 7 |
| 6:15 – 7:05 | Result | Slide 8 |
| 7:05 – 7:50 | Wrap-up | Slide 9 |

## Part 1: The problem and the design (0:00 – 2:55)

### 0:00 – 0:20 · Introduction

**Show:** Slide 1, title.

**Say:** "Hi, I'm Patrick Valdivia, and today I'm presenting my final project, Luna Terminal. It's an AI-powered company research site that runs entirely on AWS. In the next eight minutes I'll go over the problem, how it's built on AWS, a live demo, and the results of my experiment."

### 0:20 – 0:55 · The problem

**Show:** Slide 2, the problem.

**Say:** "So for the problem. To research one company, people bounce between a filing website, a watchlist app and an AI chatbot. The SEC's data is free, but the reports are long and full of jargon. That's a lot of tabs. And the chatbot rarely shows where its numbers came from, which is risky when money is involved. So I wanted one place where you can research a company and actually check the answer."

### 0:55 – 1:15 · The solution

**Show:** Slide 3, the three steps.

**Say:** "That's Luna. It's three steps. Search a ticker like Apple and see its revenue and annual reports. Save it to your private watchlist. Then ask a question, and the AI answers from the filings with a link for every fact. I'll show all three live in a minute."

### 1:15 – 2:15 · How it's built on AWS

**Show:** Slide 4. Trace the diagram with your cursor as you talk.

**Say:** "Here's how it's built. I broke the problem into needs and picked one AWS service for each. CloudFront delivers the site over HTTPS, and the files sit in a private S3 bucket. Cognito handles sign-up and sign-in. When you sign in, it gives you an access token that lasts an hour, kind of like a temporary ID badge. When you search, API Gateway checks that token before any code runs, then passes the request to Lambda, which runs my code only when someone uses it. Lambda checks DynamoDB first. If the company is already cached, it answers right away. If not, it downloads the data from SEC EDGAR, saves it for six hours, and returns it. For questions, Bedrock's Nova Micro model writes the answer, and every request leaves a log line in CloudWatch. One CloudFormation file builds all of this, and one command deletes it."

### 2:15 – 2:45 · Safe and cheap

**Show:** Slide 5.

**Say:** "I also made it safe and cheap by design. The API won't answer unless you're signed in, and your watchlist is saved under your own user ID, so nobody else can see it. On cost, one AI answer is about four thousandths of a cent, and I estimate around five dollars a month if ten thousand people used it. There are no servers billing by the hour, AI use is capped, and budget alerts watch spending."

### 2:45 – 2:55 · Demo intro

**Show:** Slide 6, live demo.

**Say:** "Alright, let's go to the demo. I'll search, save to my watchlist, and ask Luna one question."

## Part 2: Live demo (2:55 – 5:40)

### 2:55 – 3:25 · Cognito sign-in

**Show:** Switch to the Luna site tab. Click **Login** in the lower left. Briefly click "Create account" to show the sign-up form, then go back and sign in with your test account.

**Say:** "This is the live site on CloudFront. I'll click Login down here in the lower left. If you're new, you create an account with your email, and Cognito emails you a six-digit code to confirm it's really your address. I already made one, so I'll just sign in. That sign-in goes straight to Cognito, and now my browser has the access token I talked about."

### 3:25 – 3:55 · Search

**Show:** Search **AAPL**. Point at the revenue history, then open one 10-K link in a new tab and come back.

**Say:** "Now I'll search for Apple, AAPL. You can see its yearly revenue and links to its annual 10-K reports, each with its filing date. If I open one, it takes me to the actual filing on the SEC's EDGAR site, so this data is real and checkable. Behind the scenes, Lambda checked DynamoDB first, and if Apple wasn't cached it pulled this straight from the SEC."

### 3:55 – 4:20 · Watchlist

**Show:** Click **Save to watchlist**. Click it a second time and point out there is still one entry.

**Say:** "Next, I'll save Apple to my watchlist. If I click save again, there's still just one entry. It doesn't make duplicates. That's stored in DynamoDB under my Cognito user ID, so if someone else signs in, they won't see my list, and it's still here the next time I sign in."

### 4:20 – 5:05 · One AI answer

**Show:** Click **Ask Luna** and use the suggested question about the latest annual results. Wait for the answer, read one line, then click a numbered citation.

**Say:** "Now the AI part. I'll click Ask Luna and use the suggested question about Apple's latest annual results. Lambda sends the SEC facts it just retrieved to Amazon Nova Micro on Bedrock. And here's the answer. It says Apple's revenue was about 478.8 billion dollars for fiscal 2026, up from 416.2 billion the year before. Every claim has a numbered citation. If I click one, it opens the exact 10-K it came from. That's the main idea of Luna: you never have to just trust the AI."

### 5:05 – 5:40 · AWS console walkthrough

**Show:** Switch to the AWS console tabs, one after another: CloudFormation, then DynamoDB, then CloudWatch.

**Say:** "Let me show what this looks like in AWS. Here's the CloudFormation stack, aws-luna-cs446. Every resource I talked about is in this one stack: CloudFront, Cognito, API Gateway, the Lambdas and DynamoDB. In DynamoDB, here's the watchlist item I just saved, stored under my user ID. And in CloudWatch, here's the log line for my search, with its status, how long it took, and whether it hit the cache. Okay, back to the slides for my experiment."

## Part 3: Experiment and results (5:40 – 7:50)

### 5:40 – 6:15 · Experiment

**Show:** Slide 7.

**Say:** "For my experiment, I wanted to know if the cache actually makes Luna faster for the slow requests people notice. My hypothesis was that with the cache, the p95 response time would be at least 35 percent faster than downloading from the SEC every time. p95 is the time that 95 percent of requests beat, so it measures the slow end. The only thing I changed was cache on or off. I sent 72 requests on the live site, three runs of twelve pairs, back to back, and kept everything else the same."

### 6:15 – 7:05 · Result

**Show:** Slide 8. Point at the bars, then the numbers on the right.

**Say:** "And the hypothesis was supported. For slow requests, p95 went from 1,181 milliseconds without the cache to 378 with it. That's 68 percent faster, nearly double my 35 percent goal, and it passed in all three runs. Typical requests got faster too, from 941 down to 276. The cached request won all 36 pairs and saved about 0.7 seconds on a typical repeat lookup. It worked because both versions took the exact same path. The only difference was one quick DynamoDB read versus two downloads from the SEC."

### 7:05 – 7:50 · Wrap-up

**Show:** Slide 9.

**Say:** "To wrap up: serverless was a good fit, because Luna costs almost nothing when nobody's using it. The cache paid off, with one DynamoDB read beating two SEC downloads in every pair. The limits are that I tested one company, one region and one request at a time, so next I'd try a cold cache, more companies, and many users at once. After this video, one script tears down the whole stack, and the code and report are on GitHub. Thank you for watching."

**Stop recording.**

## If you're running long

- Shorten the AWS console walkthrough to only the CloudFormation stack (saves about 15 seconds).
- Skip opening the 10-K link during the search step (saves about 10 seconds).
- On slide 4, skip the token-badge comparison (saves about 5 seconds).

## After recording

1. Check that the video is **8:00 or less**, then upload it to the Final Project Presentation assignment on Canvas.
2. Tear down the stack: `aws login --profile aws-luna-cs446 --region us-east-1`, then `./scripts/teardown.ps1 -AccountId <account-id>`.
