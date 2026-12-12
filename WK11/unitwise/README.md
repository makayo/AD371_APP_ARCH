# Unitwise

AWS cloud cost optimization dashboard for a multi-tier web app.
Compare scenarios, toggle six levers, and see the savings, the commitment risk and the unit costs.

## Baseline Architecture

```mermaid
flowchart TD
    U["Users — 50,000 DAU"] --> EC2["4 × EC2 t3.xlarge"]
    EC2 --> DB["RDS PostgreSQL — Multi-AZ"]
    EC2 --> NAT["NAT Gateway"]
    NAT --> S3["Amazon S3 — 5 TB"]
    NAT --> NET["External Services"]
    EC2 --> OUT["Internet Egress"]
```

## Run it

Open `index.html` in a browser. No install, no build.
Light or dark mode follows your system setting.

## Result (recommended scenario)

|            |             Monthly |
| ---------- | ------------------: |
| Baseline   |       **$1,338.24** |
| Optimized  |         **$718.40** |
| Savings    | **$619.84 (46.3%)** |
| Annualized |          **$7,438** |

| Unit cost          | Baseline | Optimized |
| ------------------ | -------: | --------: |
| Per 10k requests   |   $0.892 |    $0.479 |
| Per 1k daily users |   $26.76 |    $14.37 |

## Scenarios

| Scenario              |     Monthly |            Saves | Committed (12 mo) |
| --------------------- | ----------: | ---------------: | ----------------: |
| Architecture only     |     $871.04 |     $467 (34.9%) |              None |
| Commitments only      |   $1,098.87 |     $239 (17.9%) |            $6,077 |
| **Full optimization** | **$718.40** | **$620 (46.3%)** |        **$3,971** |

## Levers

| Lever            | Baseline        | Recommended         | Saves/mo |
| ---------------- | --------------- | ------------------- | -------: |
| Compute size     | t3.xlarge       | m7g.large           |     $248 |
| Compute pricing  | On-Demand       | Savings Plan, 1 yr  |      $63 |
| Database         | db.m5 On-Demand | db.m5 1-yr RI       |     $104 |
| S3 traffic path  | NAT Gateway     | S3 gateway endpoint |      $83 |
| Content delivery | Direct egress   | CloudFront          |      $83 |
| Object storage   | S3 Standard     | Intelligent-Tiering |      $39 |

Applied in this order (matches the savings bridge chart).

## Commitments and risk

|                        |              Value |
| ---------------------- | -----------------: |
| Coverage               |               100% |
| Effective savings rate |              33.6% |
| Committed, 12 months   |             $3,971 |
| RDS RI break-even      |            Month 8 |
| Loss threshold         | Usage drop > 33.6% |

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

## Unit Tests

### How to Run

From the `AD371_APP_ARCH` repository root:

```bash
cd WK11/unitwise
python -m unittest test_unitwise -v
```

If already inside `WK11/unitwise`, simply run:

```bash
python -m unittest test_unitwise -v
```

### Requirements

- Python 3.8+
- No external dependencies or installations required

### Test Results

```text
Ran 32 tests in 0.070s

OK
```

**Status: 32/32 tests passed — December 11, 2026.**

The tests are defined in `test_unitwise.py`.
The `unitwise_model.py` file contains a Python implementation
of the application's cost calculation engine.

| Test Group        | What It Verifies                                                  |
| ----------------- | ----------------------------------------------------------------- |
| Baseline          | Monthly totals, category totals, unit costs                       |
| Optimization      | Recommended configuration, all 192 configurations, savings bridge |
| Guardrails        | 70% CPU cap, Multi-AZ, CPU credits, free gp3 IOPS                 |
| Network & Storage | NAT fees, free tiers, volume pricing                              |
| Commitments       | Coverage, savings rate, break-even, stress testing                |
| Inputs            | Negative, text, blank, zero, and extreme values                   |
| App Matches Model | Pricing, tiers, defaults, and CPU limits                          |

### Defect Identified and Corrected

Unit testing identified incorrect pricing calculations for higher
egress and S3 storage volume tiers. The defect was corrected in
both the application and Python model, and all 32 tests passed
after retesting.

### Browser Self-Test

1. Open the live Unitwise application.
2. Scroll to the **QA self-test** section.
3. Click **Run self-test**.
4. Verify that all 13 checks pass.

[Launch Unitwise](https://makayo.github.io/AD371_APP_ARCH/WK11/unitwise/)
