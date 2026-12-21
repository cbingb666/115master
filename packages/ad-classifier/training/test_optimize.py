import unittest

import numpy as np

from optimize import fit, metrics, node, predict, select


class Selection(unittest.TestCase):
    def test_strict_and_unknown(self):
        y = np.array([1] * 100 + [0, -1, -2])
        pred = np.ones(len(y), dtype=bool)
        pred[0] = False
        self.assertFalse(metrics(y, pred)['passed'])
        pred[0] = True
        report = metrics(y, pred)
        self.assertTrue(report['passed'])
        self.assertEqual(report['flagged'], 2)

    def test_tied_scores(self):
        y = np.array([1, 0, 1, -1])
        self.assertEqual(select(y, np.array([.9, .9, .2, .1])), .2)
        with self.assertRaises(ValueError):
            select(y, np.full(len(y), np.nan))

    def test_export(self):
        x = np.arange(40).reshape(-1, 1)
        pair = fit(x, [(i, int(i > 19), 1.) for i in range(40)], {})
        trees = [node(t['tree_structure']) for t in pair[1].dump_model()['tree_info']]
        def margin(tree, value):
            while isinstance(tree, list):
                tree = tree[2 if value <= tree[1] else 3]
            return tree
        raw = [sum(margin(t, v) for t in trees) for v in pair[0].transform(x)[:, 0]]
        np.testing.assert_allclose(1 / (1 + np.exp(-np.array(raw))), predict(pair, x))


if __name__ == '__main__':
    unittest.main()
