"""Summarize the saved AWS benchmark and recreate the report figure."""

import json
from pathlib import Path
from statistics import median, quantiles

import matplotlib.pyplot as plt


RESULTS = Path(__file__).resolve().parents[1] / "docs" / "results"
MODES = ("cached", "bypass")
THRESHOLD = 35


def p95(values):
    return quantiles(values, n=100, method="inclusive")[94]


def stats(values):
    return {"n": len(values), "p50": round(median(values), 2), "p95": round(p95(values), 2)}


def reduction(cached, bypass):
    return round(100 * (1 - p95(cached) / p95(bypass)), 2)


def main():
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
    runs = list(range(1, data["runs"] + 1))
    observations = {
        mode: [[row["latencyMs"] for row in valid if row["mode"] == mode and row["run"] == run] for run in runs]
        for mode in MODES
    }
    if any(len(values) != data["pairs"] for groups in observations.values() for values in groups):
        raise ValueError("At least one run or arm has an incomplete set of observations.")
    pooled = {mode: [value for group in observations[mode] for value in group] for mode in MODES}
    paired = {}
    for row in valid:
        paired.setdefault((row["run"], row["pair"]), {})[row["mode"]] = row["latencyMs"]
    deltas = [arms["bypass"] - arms["cached"] for arms in paired.values()]
    summary = {
        "thresholdPercent": THRESHOLD,
        "runResults": [
            {"run": run, **{mode: stats(observations[mode][index]) for mode in MODES},
             "reductionPercent": reduction(observations["cached"][index], observations["bypass"][index])}
            for index, run in enumerate(runs)
        ],
        "pooled": {mode: stats(values) for mode, values in pooled.items()},
        "reductionPercent": reduction(pooled["cached"], pooled["bypass"]),
        "medianPairedSavingsMs": round(median(deltas), 2),
        "cachedFasterPairs": sum(value > 0 for value in deltas),
        "totalPairs": len(deltas),
        "responseFailures": len(rows) - len(valid),
        "outcome": "Supported" if reduction(pooled["cached"], pooled["bypass"]) >= THRESHOLD else "Refuted",
    }
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    fig, (left, right) = plt.subplots(1, 2, figsize=(10, 3.65), constrained_layout=True)
    colors = {"cached": "#5a4899", "bypass": "#a85632"}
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
