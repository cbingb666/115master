import unittest
import numpy as np
from sparse import threshold


class TestSelection(unittest.TestCase):
    def test_ties_and_unknowns(self):
        y = np.array([1, 0, -1, 1])
        cut, f1 = threshold(y, np.array([.7, .7, .8, .9]), np.ones(4))
        self.assertEqual(cut, .7)
        self.assertAlmostEqual(f1, 2 / 201)

    def test_missing_class(self):
        with self.assertRaises(ValueError):
            threshold(np.ones(3), np.ones(3), np.ones(3))


if __name__ == '__main__':
    unittest.main()
