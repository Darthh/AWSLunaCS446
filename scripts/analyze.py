"""Summarize the saved AWS benchmark and recreate the report figure."""

import json
import random
from math import comb
from pathlib import Path
from statistics import median, quantiles

import matplotlib.pyplot as plt


# Where the raw data lives, the two arms, the 35% goal and how many bootstrap rounds to run
RESULTS = Path(__file__).resolve().parents[1] / "docs" / "results"
MODES = ("cached", "bypass")
THRESHOLD = 35
BOOTSTRAP_ROUNDS = 10_000


# The time that 95% of requests beat
def p95(values):
    return quantiles(values, n=100, method="inclusive")[94]


# Count, median, p95, min, quartiles and max for one group of times
def stats(values):
    quartiles = quantiles(values, n=4, method="inclusive")
    return {"n": len(values), "p50": round(median(values), 2), "p95": round(p95(values), 2),
            "min": round(min(values), 2), "p25": round(quartiles[0], 2),
            "p75": round(quartiles[2], 2), "max": round(max(values), 2)}


# How much faster the cached p95 is than the bypass p95, as a percent
def reduction(cached, bypass):
    return round(100 * (1 - p95(cached) / p95(bypass)), 2)


def sign_test(wins, total):
    """Exact two sided sign test. If the cache did nothing, each arm would win half the pairs."""
    tail = sum(comb(total, k) for k in range(max(wins, total - wins), total + 1)) / 2 ** total
    return min(1.0, 2 * tail)


def bootstrap_reduction(observations, runs):
    """95% interval for the pooled p95 reduction, resampling within each run and arm."""
    rng = random.Random(446)
    estimates = []
    for _ in range(BOOTSTRAP_ROUNDS):
        sample = {mode: [rng.choice(group) for group in observations[mode] for _ in group] for mode in MODES}
        estimates.append(100 * (1 - p95(sample["cached"]) / p95(sample["bypass"])))
    estimates.sort()
    return [round(estimates[int(0.025 * len(estimates))], 2), round(estimates[int(0.975 * len(estimates)) - 1], 2)]


def main():
    # Load the raw data and refuse to continue if any request failed or the data changed
    data = json.loads((RESULTS / "latency.json").read_text(encoding="utf-8"))
    rows = data["requests"]
    valid = [
        row for row in rows if row.get("status") == 200
        and row.get("cache") == {"cached": "HIT", "bypass": "BYPASS"}[row["mode"]]
    ]
    if len(valid) != len(rows):
        raise ValueError("Retain the raw failures and investigate before comparing latencies.")
    if len({row["dataHash"] for row in valid}) != 1:
        raise ValueError("The returned filing data changed between requests.")
    # Group the times by arm and by run, and make sure every run is complete
    runs = list(range(1, data["runs"] + 1))
    observations = {
        mode: [[row["latencyMs"] for row in valid if row["mode"] == mode and row["run"] == run] for run in runs]
        for mode in MODES
    }
    if any(len(values) != data["pairs"] for groups in observations.values() for values in groups):
        raise ValueError("At least one run or arm has an incomplete set of observations.")
    # Pool all runs together and pair each cached request with its bypass partner
    pooled = {mode: [value for group in observations[mode] for value in group] for mode in MODES}
    paired = {}
    for row in valid:
        paired.setdefault((row["run"], row["pair"]), {})[row["mode"]] = row["latencyMs"]
    deltas = [arms["bypass"] - arms["cached"] for arms in paired.values()]
    run_deltas = [[arms["bypass"] - arms["cached"] for (r, _), arms in sorted(paired.items()) if r == run]
                  for run in runs]
    wins = sum(value > 0 for value in deltas)
    # Build the summary that gets saved to summary.json
    summary = {
        "thresholdPercent": THRESHOLD,
        "runResults": [
            {"run": run, **{mode: stats(observations[mode][index]) for mode in MODES},
             "reductionPercent": reduction(observations["cached"][index], observations["bypass"][index]),
             "pairedSavingsMs": {"p50": round(median(run_deltas[index]), 2), "min": round(min(run_deltas[index]), 2),
                                 "max": round(max(run_deltas[index]), 2)},
             "cachedFasterPairs": sum(value > 0 for value in run_deltas[index])}
            for index, run in enumerate(runs)
        ],
        "pooled": {mode: stats(values) for mode, values in pooled.items()},
        "reductionPercent": reduction(pooled["cached"], pooled["bypass"]),
        "reductionBootstrap95": bootstrap_reduction(observations, runs),
        "bootstrapRounds": BOOTSTRAP_ROUNDS,
        "medianPairedSavingsMs": round(median(deltas), 2),
        "cachedFasterPairs": wins,
        "totalPairs": len(deltas),
        "signTestPValue": float(f"{sign_test(wins, len(deltas)):.3g}"),
        "responseFailures": len(rows) - len(valid),
        "outcome": "Supported" if reduction(pooled["cached"], pooled["bypass"]) >= THRESHOLD else "Refuted",
    }
    # Quick checks that the math behaves as expected
    assert summary["reductionBootstrap95"][0] <= summary["reductionPercent"] <= summary["reductionBootstrap95"][1]
    assert abs(sign_test(18, 36) - 1.0) < 1e-9 and sign_test(36, 36) == 2 / 2 ** 36
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    # Draw the chart: panel A shows every request, B the percentiles by run and C the paired savings
    fig, (left, right, third) = plt.subplots(1, 3, figsize=(13, 3.65), constrained_layout=True)
    for offset, values in enumerate(run_deltas):
        third.scatter([runs[offset]] * len(values), values, color="#1b5faa", s=11, alpha=0.35)
        third.scatter(runs[offset], median(values), color="#1b5faa", s=42, edgecolor="white", linewidth=0.5)
    third.axhline(0, color="#555555", linewidth=0.8)
    third.set_title("C. Paired saving (bypass − cached)", loc="left", fontweight="bold")
    third.set(ylabel="Saving per pair (ms)", xlabel="Run", xticks=runs)
    third.grid(axis="y", alpha=0.24)
    third.spines[["top", "right"]].set_visible(False)
    colors = {"cached": "#1b5faa", "bypass": "#a85632"}
    for index, mode in enumerate(MODES):
        color = colors[mode]
        for offset, values in enumerate(observations[mode]):
            x = runs[offset] + (-0.16 if index == 0 else 0.16)
            left.scatter([x] * len(values), values, color=color, s=11, alpha=0.28)
            left.scatter(x, median(values), color=color, s=42, edgecolor="white", linewidth=0.5)
        left.scatter([], [], color=color, label=mode.capitalize())
        for metric, linestyle in (("p50", "--"), ("p95", "-")):
            right.plot(runs, [result[mode][metric] for result in summary["runResults"]],
                       marker="o", linestyle=linestyle, color=color, label=f"{mode.capitalize()} {metric}")
    left.set_title("A. Individual requests and median", loc="left", fontweight="bold")
    right.set_title("B. Percentiles by run", loc="left", fontweight="bold")
    for ax in (left, right):
        ax.set(ylabel="Client latency (ms)", xlabel="Run", xticks=runs, ylim=(0, None))
        ax.grid(axis="y", alpha=0.24)
        ax.spines[["top", "right"]].set_visible(False)
        ax.legend(fontsize=8, frameon=False, labelspacing=0.3)
    fig.savefig(RESULTS / "latency.png", dpi=210, facecolor="white")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
