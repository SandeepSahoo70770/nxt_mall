import unittest

from app.product_search import expand


class ProductSearchTests(unittest.TestCase):
    def test_synonyms(self):
        for query, expected in [
            ("FRIDGE", "refrigerator"), ("Chawal", "rice"),
            ("Almirah", "wardrobe"), ("Begun", "brinjal"),
            ("Mudhi", "puffed rice"), ("T-Shirt", "tshirt"),
            ("Deo", "deodorant"), ("RC   Car", "remote control car"),
            ("Nappies", "baby diapers"), ("deodrant", "deodorant"),
            ("fridge", "refrigerator"), ("refrigerator", "fridge"),
        ]:
            with self.subTest(query=query):
                self.assertIn(expected, expand(query)[1])

    def test_empty_and_specific_queries(self):
        self.assertEqual(expand("  !!! "), ("", []))
        self.assertIn("computer mouse", expand("wireless mouse")[1] or expand("mouse")[1])
        self.assertEqual(expand("laptop bag")[0], "laptop bag")
