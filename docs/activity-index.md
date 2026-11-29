# SignalAtlas Activity Index — method `sai-1` (experimental)

The index is a **descriptive 0–100 aggregate of reported activity** for a country or region over a stated window, compared with that place's own recent baseline. It is **not** a probability of war, escalation or any future event, and it is not derived from any other product's formula. Implementation: `src/lib/domain/activity-index.ts`.

## Inputs

Deduplicated **events**, not articles, in scope during the window plus the baseline. Event time is the stated event time, otherwise the first publication time, otherwise the first-seen time. Retracted events are excluded.

| Field | Use |
|---|---|
| severity (1–4 or not assessed) | intensity weight: 0.5 / 1 / 2 / 4; not assessed = 0.25 |
| verification | confidence weight: corroborated 1.0, single source 0.6, disputed 0.5, retracted 0 |
| category | kinetic share (armed clashes and strikes) |
| document_count, publisher_count | coverage checks |

## Windows

- Window: the last **7 days**.
- Baseline: the **28 days** before the window, for the same place.

## Components (weights sum to 1)

| Key | Weight | Value (0–1) |
|---|---|---|
| intensity | 0.35 | `1 − exp(−w/3)`, where `w` = Σ(severity weight × confidence weight) per day in the window |
| change | 0.25 | `clamp((log2(r) + 2) / 4)`, where `r = (w + 0.25) / (b + 0.25)` and `b` is the baseline's weighted rate per day. A ratio of 1× scores 0.5; 4× scores 1; ¼× scores 0. |
| harm | 0.20 | share of window events rated High or Critical |
| kinetic | 0.20 | share of window events that are armed clashes or strikes |

`score = round(Σ weight × value × 100)`. Each component's points are shown in the UI, together with its explanation and the calculation timestamp.

## Coverage, normalization and missing data

- **Insufficient data.** The index is not computed when there are fewer than **4 events** or fewer than **8 source documents** across the 35-day span. The UI shows "insufficient data" and explains that low counts usually reflect thin coverage, not calm.
- **Reporting volume** is controlled by counting events after duplicate and syndicated coverage has been collapsed, and by weighting single-source events below corroborated ones.
- **Uneven coverage between regions** is handled by the change component, which compares each place with its own baseline rather than with other places. Absolute intensity is still affected by coverage, and the UI says so.
- Events without a severity contribute a small weight rather than being treated as zero or as maximum.

## Known weaknesses

- A sudden increase in source coverage (for example a newly added provider) looks like an increase in activity. Show a provider change log next to the index when adding sources.
- Severity and category come from rules, so misclassification carries through into the index.
- The weights are judgement calls, not fitted values. Change them only by publishing a new method version (`sai-2`) and keeping old scores labelled with their version.
