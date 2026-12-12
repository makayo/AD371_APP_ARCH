"""Reference cost model for Unitwise.

A plain-Python copy of the calculation engine in index.html, used by the unit
tests to check the app's math independently of the browser.
AWS us-east-1 list prices, checked December 7, 2026. 730 hours per month.
"""

from itertools import product
import math

HOURS = 730

# Assignment baseline workload (same defaults as the app's Workload assumptions).
DEFAULTS = {
    "dau": 50000, "req": 15, "vms": 4, "cpu": 18, "dbGb": 500, "iops": 2000,
    "nats": 1, "natGb": 3072, "s3Share": 60, "xaz": 500, "egress": 2048,
    "s3Gb": 5120, "puts": 500000, "gets": 2000000, "objMb": 2, "warm": 30, "cold": 30,
}

# (key, label, max value, whole number?)
FIELDS = [
    ("dau", "Daily active users", 1e10, False), ("req", "API requests", 1e7, False),
    ("vms", "App servers", 1e5, True), ("cpu", "Avg CPU on t3.xlarge", 100, False),
    ("dbGb", "Database storage", 65536, False), ("iops", "Database IOPS", 256000, False),
    ("nats", "NAT Gateways", 100, True), ("natGb", "NAT data processed", 1e9, False),
    ("s3Share", "NAT traffic bound for S3", 100, False), ("xaz", "Cross-AZ traffic", 1e9, False),
    ("egress", "Internet egress", 1e9, False), ("s3Gb", "S3 data stored", 1e9, False),
    ("puts", "S3 PUT requests", 1e13, False), ("gets", "S3 GET requests", 1e13, False),
    ("objMb", "Average object size", 1e6, False), ("warm", "Data idle 30-90 days", 100, False),
    ("cold", "Data idle 90+ days", 100, False),
]

EC2 = {
    "t3x": {"od": 0.1664, "sp": 0.12, "vcpu": 4, "base": 0.40, "burst": True},
    "t3l": {"od": 0.0832, "sp": 0.06, "vcpu": 2, "base": 0.30, "burst": True},
    "m7g": {"od": 0.0816, "sp": 0.0599, "vcpu": 2, "base": 1.00, "burst": False},
}
CREDIT = 0.05                       # T3 surplus credits, per vCPU-hour
RDS = {"m5": {"od": 129.94, "ri": 78}, "m7": {"od": 122.64, "ri": 90}}  # per instance-month
GP3_MAZ = 0.23                      # per GB-month, Multi-AZ
IOPS_MAZ = 0.04                     # per IOPS-month above the included baseline
NAT_HR = NAT_GB = 0.045
XAZ = 0.02                          # $0.01 each direction
CF_REQ = 0.01                       # per 10,000 HTTPS requests over 10M free
# Cumulative GB limits after the free allowance (100 GB internet, 1 TB CloudFront).
DTO = [(10140, 0.09), (51100, 0.085), (153500, 0.07), (math.inf, 0.05)]
CF = [(9216, 0.085), (50176, 0.08), (152576, 0.06), (510976, 0.04), (math.inf, 0.03)]
S3 = [(51200, 0.023), (512000, 0.022), (math.inf, 0.021)]
IA, AIA, MON, PUT, GET = 0.0125, 0.004, 0.0025, 0.005, 0.0004

LEVERS = {
    "size": ["t3x", "t3l", "m7g"],
    "buy": ["od", "sp"],
    "db": ["m5od", "m5ri", "m7od", "m7ri"],
    "vpce": ["nat", "gw"],
    "cdn": ["dir", "cf"],
    "tier": ["std", "it"],
}
BASE = {"size": "t3x", "buy": "od", "db": "m5od", "vpce": "nat", "cdn": "dir", "tier": "std"}


def tiered(gb, tiers):
    """Cost of gb under cumulative tier limits [(upper_limit_gb, rate), ...]."""
    left, prev, total = max(0.0, gb), 0.0, 0.0
    for limit, rate in tiers:
        span = min(left, limit - prev)
        if span <= 0:
            break
        total += span * rate
        left -= span
        prev = limit
    return total


def sanitize(raw):
    """Blank, text and negative values become 0; values are capped; percentages too."""
    w, fixed = {}, []
    for key, label, cap, whole in FIELDS:
        text = str(raw.get(key, "")).strip()
        try:
            n = float(text)
            ok = text != "" and math.isfinite(n)
        except ValueError:
            ok = False
        if not ok:
            n = 0.0
            fixed.append(f"{label}: not a number")
        elif n < 0:
            n = 0.0
            fixed.append(f"{label}: negative")
        if n > cap:
            n = cap
            fixed.append(f"{label}: capped")
        w[key] = math.floor(n) if whole else n
    if w["warm"] + w["cold"] > 100:
        w["cold"] = 100 - w["warm"]
        fixed.append("idle shares over 100%")
    return w, fixed


def util(w, size):
    """Projected average CPU on a size, from load measured on 4-vCPU t3.xlarge."""
    return w["cpu"] / 100 * 4 / EC2[size]["vcpu"]


def cost(w, l):
    """Monthly line items as {category: {item: dollars}}."""
    i = EC2[l["size"]]
    u = util(w, l["size"])
    rate = i["sp"] if l["buy"] == "sp" else i["od"]
    credits = w["vms"] * HOURS * (u - i["base"]) * i["vcpu"] * CREDIT if i["burst"] and u > i["base"] else 0.0
    rds = RDS[l["db"][:2]][l["db"][2:]]
    included = 12000 if w["dbGb"] >= 400 else 3000
    via_nat = w["natGb"] * ((1 - w["s3Share"] / 100) if l["vpce"] == "gw" else 1)
    cf = l["cdn"] == "cf"
    hot = max(0.0, 1 - (w["warm"] + w["cold"]) / 100)
    objects = w["s3Gb"] * 1024 / w["objMb"] if w["objMb"] > 0 else 0
    it = l["tier"] == "it"
    if it:
        storage = tiered(w["s3Gb"] * hot, S3) + w["s3Gb"] * w["warm"] / 100 * IA + w["s3Gb"] * w["cold"] / 100 * AIA
    else:
        storage = tiered(w["s3Gb"], S3)
    return {
        "Compute": {"instances": w["vms"] * HOURS * rate, "credits": credits},
        "Database": {"instances": 2 * rds, "storage": w["dbGb"] * GP3_MAZ,
                     "iops": max(0, w["iops"] - included) * IOPS_MAZ},
        "Networking": {"nat_hours": w["nats"] * HOURS * NAT_HR, "nat_data": via_nat * NAT_GB,
                       "cross_az": w["xaz"] * XAZ},
        "Egress & CDN": {"transfer": tiered(w["egress"] - 1024, CF) if cf else tiered(w["egress"] - 100, DTO),
                         "cf_requests": max(0, w["req"] * 1e6 - 1e7) / 1e4 * CF_REQ if cf else 0.0},
        "Storage": {"s3": storage,
                    "monitoring": objects / 1000 * MON if it and w["objMb"] > 0.125 else 0.0,
                    "requests": w["puts"] / 1000 * PUT + w["gets"] / 1000 * GET},
    }


def total(lines):
    return sum(v for cat in lines.values() for v in cat.values())


def calc(w, l):
    base, opt = total(cost(w, BASE)), total(cost(w, l))
    sav = base - opt
    return {"base": base, "opt": opt, "sav": sav, "pct": sav / base * 100 if base > 0 else 0.0}


def commit(w, l):
    """Commitment metrics: coverage, effective savings rate, break-even, loss threshold."""
    i = EC2[l["size"]]
    sp, ri, dk = l["buy"] == "sp", l["db"].endswith("ri"), l["db"][:2]
    c_od = w["vms"] * HOURS * i["od"]
    c_act = w["vms"] * HOURS * (i["sp"] if sp else i["od"])
    d_od = 2 * RDS[dk]["od"]
    d_act = 2 * RDS[dk]["ri" if ri else "od"]
    od_eq, act = c_od + d_od, c_act + d_act
    covered = (c_od if sp else 0) + (d_od if ri else 0)
    fixed_mo = (c_act if sp else 0) + (d_act if ri else 0)
    return {
        "covered": covered, "fixed_mo": fixed_mo, "committed": fixed_mo * 12,
        "esr": 1 - act / od_eq if od_eq > 0 else 0.0,
        "coverage": covered / od_eq if od_eq > 0 else 0.0,
        "ri_break_even": math.ceil(d_act * 12 / d_od) if ri and d_od > 0 else None,
        "loss_threshold": 1 - fixed_mo / covered if covered > 0 else 0.0,
    }


def stress(w, l, drop):
    """Net monthly saving of commitments if usage falls by `drop` (0-1)."""
    c = commit(w, l)
    return c["covered"] * (1 - drop) - c["fixed_mo"]


ALL = [dict(zip(LEVERS, combo)) for combo in product(*LEVERS.values())]


def safe(w, l):
    return util(w, l["size"]) <= 0.70 or l["size"] == "t3x"


def best_where(w, keep=lambda l: True):
    top, low = dict(BASE), calc(w, BASE)["opt"]
    for l in ALL:
        if safe(w, l) and keep(l):
            c = calc(w, l)["opt"]
            if c < low - 1e-9:
                top, low = l, c
    return top


SCENARIOS = {
    "arch": lambda l: l["buy"] == "od" and l["db"].endswith("od"),
    "commit": lambda l: l["size"] == "t3x" and l["vpce"] == "nat" and l["cdn"] == "dir" and l["tier"] == "std",
    "full": lambda l: True,
}


def bridge(w, l):
    """Savings of each lever, applied in order from the baseline."""
    cur, prev, out = dict(BASE), calc(w, BASE)["opt"], {}
    for key in LEVERS:
        cur[key] = l[key]
        now = calc(w, cur)["opt"]
        out[key] = prev - now
        prev = now
    return out
