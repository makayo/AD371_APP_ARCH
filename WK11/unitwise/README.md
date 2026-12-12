# Unitwise

AWS cloud cost optimization dashboard for a multi-tier web app.
Compare scenarios, toggle six levers, and see the savings, the commitment risk and the unit costs.

## Run it

Open `index.html` in a browser. No install, no build.
Light or dark mode follows your system setting.

## Result (recommended scenario)

| | Monthly |
|---|---:|
| Baseline | **$1,338.24** |
| Optimized | **$718.40** |
| Savings | **$619.84 (46.3%)** |
| Annualized | **$7,438** |

| Unit cost | Baseline | Optimized |
|---|---:|---:|
| Per 10k requests | $0.892 | $0.479 |
| Per 1k daily users | $26.76 | $14.37 |

## Scenarios

| Scenario | Monthly | Saves | Committed (12 mo) |
|---|---:|---:|---:|
| Architecture only | $871.04 | $467 (34.9%) | None |
| Commitments only | $1,098.87 | $239 (17.9%) | $6,077 |
| **Full optimization** | **$718.40** | **$620 (46.3%)** | **$3,971** |

## Levers

| Lever | Baseline | Recommended | Saves/mo |
|---|---|---|---:|
| Compute size | t3.xlarge | m7g.large | $248 |
| Compute pricing | On-Demand | Savings Plan, 1 yr | $63 |
| Database | db.m5 On-Demand | db.m5 1-yr RI | $104 |
| S3 traffic path | NAT Gateway | S3 gateway endpoint | $83 |
| Content delivery | Direct egress | CloudFront | $83 |
| Object storage | S3 Standard | Intelligent-Tiering | $39 |

Applied in this order (matches the savings bridge chart).

## Commitments and risk

| | Value |
|---|---:|
| Coverage | 100% |
| Effective savings rate | 33.6% |
| Committed, 12 months | $3,971 |
| RDS RI break-even | Month 8 |
| Loss threshold | Usage drop > 33.6% |

Stress test: at a 30% usage drop, commitments still save $18/mo.
At 50%, they cost $82/mo more than On-Demand.

## Baseline workload

- 4 × t3.xlarge, 18% CPU
- RDS PostgreSQL db.m5.large, Multi-AZ, 500 GiB gp3
- 3 TB through NAT, 2 TB egress
- 5 TB in S3
- 50k daily users, 15M requests/mo

## Key formulas

```
EC2            = servers × 730 h × rate
RDS            = 2 × instance (Multi-AZ)
NAT            = 730 h × $0.045 + GB × $0.045
Egress         = (GB − 100 free) × $0.09
CloudFront     = (GB − 1 TB free) × $0.085
Savings        = baseline − optimized
Eff. savings   = 1 − committed cost ÷ On-Demand cost
RI break-even  = upfront ÷ monthly On-Demand cost
Loss threshold = 1 − committed cost ÷ covered On-Demand cost
```

## Guardrails

- Multi-AZ always on
- No Spot instances
- CPU never over 70%
- No Redis (it would only add cost)

## Caught in the AI draft

- Billed free gp3 IOPS (12,000 are included)
- Missed t3.large extra CPU credits
- Missed the NAT $0.045/GB fee

## Prices

AWS us-east-1, checked Dec 7, 2026. Full list is in the app.
Recheck rows marked **Confirm** in the AWS Pricing Calculator.

## Unit tests

```
python -m unittest -v
```

32 tests in `test_unitwise.py`, no installs needed (Python 3.8+).
`unitwise_model.py` is a Python copy of the app's cost engine.
The tests check it against hand-calculated numbers, and check that the
prices and tiers in `index.html` match it.

| Test group | What it proves |
|---|---|
| Baseline | $1,338.24 total, category totals, unit costs |
| Optimization | $718.40 recommended, all 192 configs add up, bridge steps, scenarios |
| Guardrails | 70% CPU cap, Multi-AZ, t3.large credits, free gp3 IOPS |
| Network & storage | NAT fee, free tiers, volume tiers above 10 TB and 500 TB |
| Commitments | coverage, 33.6% savings rate, month-8 break-even, stress test |
| Inputs | negative, text, blank, caps, zero and extreme workloads |
| App matches model | prices, tiers, defaults and CPU cap in `index.html` |

The tests caught one real bug: volume tiers above 10 TB of egress
(and 450 TB of S3) were mispriced. Fixed in the app and the model.

## QA

Click **Run self-test** in the app. 13/13 should pass.

- ✅ Totals add up
- ✅ Optimized + savings = baseline (all 192 configs)
- ✅ Savings bridge adds up to the savings
- ✅ Effective savings rate and break-even match hand math
- ✅ Full optimization beats each partial scenario
- ✅ 0, negative, text, 10M users → no NaN
- ✅ Reset works
- ✅ Desktop, phone, light and dark: no console errors
