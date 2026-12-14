import unittest
import numpy as np
from tools.build import init

class StateInitializationTests(unittest.TestCase):
    def entry(self, name, shape, dtype, fill):
        return dict(input_name=name, shape=shape, dtype=dtype, fill=fill)

    def test_empty_cache_preserves_shape_and_dtype(self):
        result = init([self.entry("cache", [2, 1, 0, 16, 64], "float32", "empty")])
        self.assertEqual(result["cache"].shape, (2, 1, 0, 16, 64))
        self.assertEqual(result["cache"].dtype, np.float32)
        self.assertEqual(result["cache"].size, 0)

    def test_other_initial_values(self):
        result = init([self.entry("flag", [1], "bool", "ones"),
                       self.entry("offset", [1], "int64", "zeros"),
                       self.entry("cache", [1, 2], "float32", "nan")])
        self.assertTrue(result["flag"][0])
        self.assertEqual(result["offset"][0], 0)
        self.assertTrue(np.isnan(result["cache"]).all())

    def test_invalid_fill_fails_closed(self):
        for fill in ("empty", "unexpected"):
            with self.assertRaises(ValueError):
                init([self.entry("cache", [1], "float32", fill)])

if __name__ == "__main__":
    unittest.main()
