// The eight companies in the class demo. The CIK is the id the SEC uses for each one
const companies = [
  { symbol: "AAPL", name: "Apple", cik: "0000320193", sector: "Consumer electronics" },
  { symbol: "MSFT", name: "Microsoft", cik: "0000789019", sector: "Enterprise software" },
  { symbol: "NVDA", name: "NVIDIA", cik: "0001045810", sector: "Semiconductors" },
  { symbol: "GOOGL", name: "Alphabet", cik: "0001652044", sector: "Internet services" },
  { symbol: "AMZN", name: "Amazon", cik: "0001018724", sector: "Retail and cloud" },
  { symbol: "META", name: "Meta Platforms", cik: "0001326801", sector: "Internet services" },
  { symbol: "TSLA", name: "Tesla", cik: "0001318605", sector: "Automotive" },
  { symbol: "JPM", name: "JPMorgan Chase", cik: "0000019617", sector: "Banking" },
];

// Exact ticker lookup
export function findCompany(symbol) {
  return companies.find((company) => company.symbol === symbol);
}

// Loose match on ticker or company name, ignoring case
export function searchCompanies(query) {
  const term = query.trim().toLowerCase();
  return companies.filter(({ symbol, name }) => symbol.toLowerCase().includes(term) || name.toLowerCase().includes(term));
}

// Builds the link to a filing's index page on the SEC website
function filingUrl(cik, accession) {
  return `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replaceAll("-", "")}/${accession}-index.htm`;
}

// The shapes we expect from SEC data. Rows that do not match get skipped
const accessionFormat = /^\d{10}-\d{2}-\d{6}$/;
const dateFormat = /^\d{4}-\d{2}-\d{2}$/;
// Companies report revenue under different tags, so we check a few of them
const revenueTags = [
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "Revenues",
  "SalesRevenueNet",
  "InterestAndDividendIncomeOperating",
];

// Turns the raw SEC data into a small clean object the page and the AI can both use
export function normalizeResearch(company, companyFacts, submissions, retrievedAt) {
  const annual = new Map();
  const gaap = companyFacts.facts?.["us-gaap"] ?? {};
  // Banks use a different revenue presentation. Keep different metrics out of the same series.
  const tags = company.symbol === "JPM" ? revenueTags.slice(-1) : revenueTags.slice(0, -1);
  for (const tag of tags) {
    for (const row of gaap[tag]?.units?.USD ?? []) {
      // Only keep annual report rows with real dates and a real dollar amount
      if (row.form !== "10-K" || !dateFormat.test(row.end) || !dateFormat.test(row.filed) ||
          !accessionFormat.test(row.accn) || !Number.isFinite(row.val) || row.val < 0) continue;
      // A full fiscal year is about 365 days. This throws out quarter numbers that sneak into annual reports
      const days = (Date.parse(row.end) - Date.parse(row.start)) / 86_400_000;
      if (!(days >= 330 && days <= 400)) continue;
      // If the same year shows up more than once, trust the newest filing
      const existing = annual.get(row.end);
      if (!existing || row.filed > existing.filed) {
        annual.set(row.end, { end: row.end, amount: row.val, filed: row.filed, url: filingUrl(company.cik, row.accn) });
      }
    }
  }

  // Grab the six newest annual, quarterly and current event reports
  const recent = submissions.filings?.recent ?? {};
  const filings = [];
  for (const [index, form] of (recent.form ?? []).entries()) {
    const accession = recent.accessionNumber?.[index];
    const date = recent.filingDate?.[index];
    if (!["10-K", "10-Q", "8-K"].includes(form) || !accessionFormat.test(accession) || !dateFormat.test(date)) continue;
    filings.push({ form, date, url: filingUrl(company.cik, accession) });
    if (filings.length === 6) break;
  }

  return {
    company,
    metric: company.symbol === "JPM" ? "Annual interest and dividend income" : "Annual reported revenue",
    // Keep the last five years, oldest first
    series: [...annual.values()].sort((a, b) => a.end.localeCompare(b.end)).slice(-5),
    filings,
    retrievedAt,
    source: {
      name: "SEC EDGAR",
      url: `https://www.sec.gov/edgar/browse/?CIK=${Number(company.cik)}`,
    },
  };
}

// Pulls the company facts and the filing list from the SEC at the same time
export async function retrieveResearch(company, { fetchData = fetch } = {}) {
  const endpoints = [
    `https://data.sec.gov/api/xbrl/companyfacts/CIK${company.cik}.json`,
    `https://data.sec.gov/submissions/CIK${company.cik}.json`,
  ];
  const [facts, submissions] = await Promise.all(endpoints.map(async (url) => {
    // The SEC asks every script to say who it is. We also give up after 7 seconds so a slow SEC cannot hang the Lambda
    const response = await fetchData(url, {
      headers: { "user-agent": "Luna Terminal CS446 (contact@lunaterminal.com)", accept: "application/json" },
      signal: AbortSignal.timeout(7_000),
    });
    if (!response.ok) throw new Error(`SEC EDGAR returned ${response.status}`);
    return response.json();
  }));
  const research = normalizeResearch(company, facts, submissions, new Date().toISOString());
  if (!research.series.length && !research.filings.length) throw new Error("SEC EDGAR returned no usable filings");
  return research;
}

// Packs the research for the AI and numbers every source so the answer can cite [1], [2] and so on
export function researchEvidence(research) {
  const sources = [];
  // Reuse the same number when a link was already cited
  const cite = (label, url) => {
    const previous = sources.findIndex((source) => source.url === url);
    if (previous >= 0) return previous + 1;
    return sources.push({ label, url });
  };
  const data = {
    company: research.company.name,
    ticker: research.company.symbol,
    metric: research.metric,
    retrievedAt: research.retrievedAt,
    annual: research.series.map((row) => ({
      fiscalPeriodEnd: row.end, valueUsd: row.amount, filed: row.filed, citation: cite(`Form 10-K filed ${row.filed}`, row.url),
    })),
    filings: research.filings.slice(0, 3).map((filing) => ({
      form: filing.form, filed: filing.date, citation: cite(`Form ${filing.form} filed ${filing.date}`, filing.url),
    })),
  };
  return { data, sources };
}
