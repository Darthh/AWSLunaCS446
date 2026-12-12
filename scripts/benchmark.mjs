import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

// Three runs of 12 pairs, all on AAPL, with a short pause between requests
const runs = 3;
const pairs = 12;
const symbol = "AAPL";
const spacingMs = 550;

// Sorts object keys so the same data always hashes the same way
function canonicalObject(_key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

// Times cached versus bypass requests against the live site and saves the results as JSON and CSV
export async function benchmark(site, accessToken, outputDirectory) {
  if (!accessToken) throw new Error("LUNA_ACCESS_TOKEN is required.");
  const url = new URL(`/api/class-research/research/${symbol}`, site);
  if (url.protocol !== "https:") throw new Error("Use the HTTPS CloudFront URL.");
  const requests = [];
  const startedAt = new Date().toISOString();

  // Times one request from the moment it is sent until the whole body has been read
  async function sample(mode) {
    const target = new URL(url);
    if (mode === "bypass") target.searchParams.set("cache", "bypass");
    const started = performance.now();
    try {
      const response = await fetch(target, {
        headers: { authorization: `Bearer ${accessToken}`, "cache-control": "no-store" },
        signal: AbortSignal.timeout(28_000),
      });
      const content = await response.text();
      const latencyMs = Number((performance.now() - started).toFixed(2));
      const cache = response.headers.get("x-luna-cache");
      const requestId = response.headers.get("x-luna-request-id");
      if (!response.ok) return { status: response.status, latencyMs, cache, requestId };
      // Drop the timestamp before hashing so we can prove both modes returned the same data
      const { retrievedAt, ...payload } = JSON.parse(content);
      const dataHash = createHash("sha256").update(JSON.stringify(payload, canonicalObject)).digest("hex");
      return { status: response.status, latencyMs, cache, requestId, dataHash };
    } catch (error) {
      // Record timeouts and network errors instead of stopping the whole run
      return { status: 0, latencyMs: Number((performance.now() - started).toFixed(2)), error: error.name };
    }
  }

  for (let run = 1; run <= runs; run++) {
    // These unmeasured requests warm both the application cache and the HTTP connection.
    const seed = await sample("cached");
    await delay(spacingMs);
    const hit = await sample("cached");
    if (seed.status !== 200 || hit.status !== 200 || hit.cache !== "HIT") {
      throw new Error(`Could not warm DynamoDB cache for run ${run}: ${seed.status}, ${hit.status}/${hit.cache}.`);
    }
    for (let pair = 1; pair <= pairs; pair++) {
      // Flip which mode goes first each pair so the order does not skew the results
      const modes = (run + pair) % 2 ? ["cached", "bypass"] : ["bypass", "cached"];
      for (const mode of modes) {
        await delay(spacingMs);
        requests.push({ run, pair, mode, ...await sample(mode) });
      }
    }
    const usable = requests.filter((r) => r.run === run && r.status === 200).length;
    console.log(`Run ${run}: ${usable}/${pairs * 2} requests returned 200.`);
  }

  // Save every timed request as JSON and as a CSV spreadsheet
  await mkdir(outputDirectory, { recursive: true });
  const result = { site: url.origin, startedAt, node: process.version, symbol, runs, pairs, spacingMs, requests };
  await writeFile(new URL("latency.json", pathToFileURL(outputDirectory + "/")), JSON.stringify(result, null, 2) + "\n");
  const columns = ["run", "pair", "mode", "status", "latencyMs", "cache", "requestId", "dataHash", "error"];
  const csv = [columns.join(","), ...requests.map((row) => columns.map((key) => row[key] ?? "").join(","))].join("\n");
  await writeFile(new URL("latency.csv", pathToFileURL(outputDirectory + "/")), csv + "\n");
  return result;
}

// Only runs when called straight from the command line, not when imported
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, outputDirectory = "docs/results"] = process.argv.slice(2);
  if (!site) throw new Error("Usage: npm run benchmark -- https://site.example [output-directory]");
  await benchmark(site, process.env.LUNA_ACCESS_TOKEN, outputDirectory);
}
