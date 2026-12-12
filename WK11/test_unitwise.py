"""Unit tests for Unitwise. Run: python -m unittest -v"""

import math
import pathlib
import unittest

import unitwise_model as m

W = m.sanitize(m.DEFAULTS)[0]
BEST = m.best_where(W)
HTML = pathlib.Path(__file__).with_name("index.html")


class TestBaseline(unittest.TestCase):
    def test_total_matches_hand_calculation(self):
        self.assertAlmostEqual(m.total(m.cost(W, m.BASE)), 1338.238, places=3)

    def test_category_totals(self):
        lines = m.cost(W, m.BASE)
        expected = {"Compute": 485.888, "Database": 374.88, "Networking": 181.09,
                    "Egress & CDN": 175.32, "Storage": 121.06}
        for cat, value in expected.items():
            with self.subTest(cat=cat):
                self.assertAlmostEqual(sum(lines[cat].values()), value, places=2)

    def test_unit_costs(self):
        base = m.calc(W, m.BASE)["base"]
        self.assertAlmostEqual(base / (W["req"] * 100), 0.892, places=3)   # per 10k requests
        self.assertAlmostEqual(base / (W["dau"] / 1000), 26.76, places=2)  # per 1k daily users


class TestOptimization(unittest.TestCase):
    def test_recommended_configuration(self):
        self.assertEqual(BEST, {"size": "m7g", "buy": "sp", "db": "m5ri", "vpce": "gw", "cdn": "cf", "tier": "it"})

    def test_recommended_cost_and_savings(self):
        c = m.calc(W, BEST)
        self.assertAlmostEqual(c["opt"], 718.3956, places=3)
        self.assertAlmostEqual(c["sav"], 619.84, places=2)
        self.assertAlmostEqual(c["pct"], 46.32, places=2)

    def test_optimized_plus_savings_equals_baseline_for_all_192_configs(self):
        self.assertEqual(len(m.ALL), 192)
        for l in m.ALL:
            c = m.calc(W, l)
            self.assertAlmostEqual(c["opt"] + c["sav"], c["base"], places=9)

    def test_bridge_steps(self):
        steps = m.bridge(W, BEST)
        expected = {"size": 247.62, "buy": 63.36, "db": 103.88, "vpce": 82.94, "cdn": 83.28, "tier": 38.76}
        for key, value in expected.items():
            with self.subTest(lever=key):
                self.assertAlmostEqual(steps[key], value, places=2)
        self.assertAlmostEqual(sum(steps.values()), m.calc(W, BEST)["sav"], places=9)

    def test_scenarios(self):
        cost = {k: m.calc(W, m.best_where(W, f))["opt"] for k, f in m.SCENARIOS.items()}
        self.assertAlmostEqual(cost["arch"], 871.04, places=2)
        self.assertAlmostEqual(cost["commit"], 1098.87, places=2)
        self.assertAlmostEqual(cost["full"], 718.40, places=2)
        self.assertLessEqual(cost["full"], min(cost["arch"], cost["commit"]))


class TestGuardrails(unittest.TestCase):
    def test_cpu_ceiling(self):
        self.assertAlmostEqual(m.util(W, BEST["size"]), 0.36)
        hot = dict(W, cpu=50)   # 100% on a 2-vCPU box
        self.assertEqual(m.best_where(hot)["size"], "t3x")

    def test_multi_az_always_doubles_database(self):
        for db in m.LEVERS["db"]:
            line = m.cost(W, dict(m.BASE, db=db))["Database"]["instances"]
            self.assertAlmostEqual(line, 2 * m.RDS[db[:2]][db[2:]])

    def test_t3_large_surplus_credits(self):
        credits = m.cost(W, dict(m.BASE, size="t3l"))["Compute"]["credits"]
        self.assertAlmostEqual(credits, 17.52, places=2)

    def test_gp3_iops_included(self):
        self.assertEqual(m.cost(W, m.BASE)["Database"]["iops"], 0)
        self.assertAlmostEqual(m.cost(dict(W, iops=15000), m.BASE)["Database"]["iops"], 120.0)


class TestNetworkAndStorage(unittest.TestCase):
    def test_nat_fee_and_gateway_endpoint(self):
        nat = m.cost(W, m.BASE)["Networking"]["nat_data"]
        gw = m.cost(W, dict(m.BASE, vpce="gw"))["Networking"]["nat_data"]
        self.assertAlmostEqual(nat, 3072 * 0.045)
        self.assertAlmostEqual(gw, 3072 * 0.40 * 0.045)

    def test_egress_free_tiers(self):
        small = dict(W, egress=900)
        self.assertEqual(m.cost(small, dict(m.BASE, cdn="cf"))["Egress & CDN"]["transfer"], 0)
        self.assertAlmostEqual(m.cost(small, m.BASE)["Egress & CDN"]["transfer"], 800 * 0.09)

    def test_egress_tiers_above_10_tb(self):
        big = dict(W, egress=20000)
        expected = (10240 - 100) * 0.09 + (20000 - 10240) * 0.085
        self.assertAlmostEqual(m.cost(big, m.BASE)["Egress & CDN"]["transfer"], expected)

    def test_egress_tiers_above_50_tb(self):
        huge = dict(W, egress=60000)
        expected = 10140 * 0.09 + 40960 * 0.085 + (60000 - 51200) * 0.07
        self.assertAlmostEqual(m.cost(huge, m.BASE)["Egress & CDN"]["transfer"], expected)

    def test_cloudfront_tiers_above_10_tb(self):
        big = dict(W, egress=60000)
        expected = (10240 - 1024) * 0.085 + 40960 * 0.08 + (60000 - 51200) * 0.06
        self.assertAlmostEqual(m.cost(big, dict(m.BASE, cdn="cf"))["Egress & CDN"]["transfer"], expected)

    def test_s3_tiers_above_500_tb(self):
        big = dict(W, s3Gb=600000)
        expected = 51200 * 0.023 + (512000 - 51200) * 0.022 + (600000 - 512000) * 0.021
        self.assertAlmostEqual(m.cost(big, m.BASE)["Storage"]["s3"], expected)

    def test_intelligent_tiering(self):
        s = m.cost(W, dict(m.BASE, tier="it"))["Storage"]
        self.assertAlmostEqual(s["s3"], 5120 * (0.4 * 0.023 + 0.3 * 0.0125 + 0.3 * 0.004))
        self.assertAlmostEqual(s["monitoring"], 2621440 / 1000 * 0.0025)


class TestCommitments(unittest.TestCase):
    def setUp(self):
        self.c = m.commit(W, BEST)

    def test_coverage_and_effective_savings_rate(self):
        self.assertAlmostEqual(self.c["coverage"], 1.0)
        self.assertAlmostEqual(self.c["esr"], 1 - 330.908 / 498.152, places=6)

    def test_committed_and_break_even(self):
        self.assertAlmostEqual(self.c["committed"], 3970.896, places=3)
        self.assertEqual(self.c["ri_break_even"], 8)

    def test_stress_test(self):
        self.assertAlmostEqual(m.stress(W, BEST, 0.30), 17.80, places=2)
        self.assertAlmostEqual(m.stress(W, BEST, 0.50), -81.83, places=2)
        self.assertAlmostEqual(m.stress(W, BEST, self.c["loss_threshold"]), 0, places=9)

    def test_no_commitments(self):
        c = m.commit(W, m.BASE)
        self.assertEqual((c["committed"], c["coverage"], c["esr"]), (0, 0, 0))


class TestInputs(unittest.TestCase):
    def test_negative_text_and_blank_become_zero(self):
        w, fixed = m.sanitize(dict(m.DEFAULTS, vms=-5, cpu="abc", egress=""))
        self.assertEqual((w["vms"], w["cpu"], w["egress"]), (0, 0, 0))
        self.assertEqual(len(fixed), 3)

    def test_caps_and_percent_guard(self):
        w, _ = m.sanitize(dict(m.DEFAULTS, iops=1e9, warm=80, cold=70))
        self.assertEqual(w["iops"], 256000)
        self.assertEqual(w["cold"], 20)

    def test_all_zero_workload_is_finite(self):
        z = m.sanitize({k: 0 for k in m.DEFAULTS})[0]
        c = m.calc(z, m.best_where(z))
        self.assertTrue(all(math.isfinite(v) for v in c.values()))
        self.assertAlmostEqual(c["base"], 2 * 129.94)   # only the always-on database
        self.assertTrue(math.isfinite(m.commit(z, m.best_where(z))["esr"]))

    def test_extreme_workload_is_finite(self):
        big = m.sanitize(dict(m.DEFAULTS, dau=1e7, req=1e5, vms=1e4, natGb=1e7, egress=1e7,
                              s3Gb=1e7, puts=1e12, gets=1e12, xaz=1e7))[0]
        c = m.calc(big, m.best_where(big))
        self.assertTrue(all(math.isfinite(v) for v in c.values()))

    def test_defaults_survive_sanitize(self):
        self.assertEqual(m.sanitize(m.DEFAULTS)[0], m.DEFAULTS)


@unittest.skipUnless(HTML.exists(), "index.html not found next to the tests")
class TestAppMatchesModel(unittest.TestCase):
    """The app's own constants must match this model, so the tests stay honest."""

    def setUp(self):
        self.src = HTML.read_text(encoding="utf-8")

    def test_prices(self):
        for snippet in ["t3x:{od:.1664,sp:.12", "t3l:{od:.0832,sp:.06", "m7g:{od:.0816,sp:.0599",
                        "credit:.05", "rds:{m5:{od:129.94,ri:78},m7:{od:122.64,ri:90}}",
                        "gp3:.23,iops:.04", "natHr:.045,natGb:.045,xaz:.02,cfReq:.01",
                        "ia:.0125,aia:.004,mon:.0025,put:.005,get:.0004"]:
            with self.subTest(snippet=snippet):
                self.assertIn(snippet, self.src)

    def test_volume_tiers(self):
        for snippet in ["dto:[[10140,.09],[51100,.085],[153500,.07],[Infinity,.05]]",
                        "cf:[[9216,.085],[50176,.08],[152576,.06],[510976,.04],[Infinity,.03]]",
                        "s3:[[51200,.023],[512000,.022],[Infinity,.021]]"]:
            with self.subTest(snippet=snippet):
                self.assertIn(snippet, self.src)

    def test_defaults(self):
        self.assertIn("const D={dau:50000,req:15,vms:4,cpu:18,dbGb:500,iops:2000,nats:1,natGb:3072,"
                      "s3Share:60,xaz:500,egress:2048,s3Gb:5120,puts:500000,gets:2000000,objMb:2,warm:30,cold:30}",
                      self.src)

    def test_cpu_ceiling(self):
        self.assertIn("util(w,l.size)<=.7", self.src)


if __name__ == "__main__":
    unittest.main()
