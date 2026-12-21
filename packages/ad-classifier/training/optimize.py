"""Offline family-held-out fitting. Only the final evaluation reads confirmation scores."""
from collections import Counter
import json
import os
from pathlib import Path
import sys

import lightgbm as lgb
import numpy as np
from sklearn.preprocessing import StandardScaler

SEED = 20261222


def read(path):
    return json.loads(path.read_text())


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')))


def metrics(y, pred):
    tp, fp, tn, fn, unknown, flagged = [int(m.sum()) for m in (
        (y == 1) & pred, (y == 0) & pred, (y == 0) & ~pred, (y == 1) & ~pred,
        y < 0, (y < 0) & pred)]
    return dict(tp=tp, fp=fp, tn=tn, fn=fn, unknown=unknown, flagged=flagged,
                candidates=int(pred.sum()), n=len(y), conflict=int((y == -2).sum()),
                p=tp / (tp + fp) if tp + fp else None,
                r=tp / (tp + fn) if tp + fn else None,
                passed=bool(tp and tp > 99 * max(fp, fn)))


def select(y, scores):
    if not np.isfinite(scores).all() or not ((y == 1).any() and (y == 0).any()):
        raise ValueError("invalid validation")
    order = np.argsort(-scores)
    s, t = scores[order], y[order]
    ends = np.r_[s[1:] != s[:-1], True]
    hits = np.cumsum(t == 1)[ends]
    p = hits / np.maximum(1, np.cumsum(t >= 0)[ends])
    r = hits / hits[-1]
    return float(s[ends][np.minimum(p, r).argmax()])


def load(path):
    data = read(path)
    rows = data.pop('records')
    x = np.zeros((len(rows), 28 + 1024))
    for i, row in enumerate(rows):
        x[i, :28] = row.pop('x')
        for j, v in row.pop('grams'):
            x[i, j + 28] = v
    return data, rows, x


def fit(x, sample, config):
    ids, y, w = np.array(sample).T
    ids, y = ids.astype(int), y.astype(int)
    scale = StandardScaler().fit(x[ids])
    w *= len(y) / (2 * np.bincount(y)[y])
    model = lgb.LGBMClassifier(n_estimators=config.get('trees', 60), num_leaves=7,
                               min_child_samples=config.get('leaf', 5), verbosity=-1,
                               random_state=42, n_jobs=1)
    model.fit(scale.transform(x[ids]), y, sample_weight=w)
    return scale, model.booster_


def predict(pair, x):
    scale, model = pair
    return model.predict(scale.transform(x), num_threads=1)


def out_of_fold(plans, x, sample, config):
    results = []
    for plan in plans:
        pair = fit(x, sample(plan), config)
        ids, y = np.array(plan['test']).T
        results.append((ids, y, predict(pair, x[ids])))
    return tuple(map(np.concatenate, zip(*results)))


def diagnose(work, data, rows, x):
    ids, y, scores = out_of_fold(data['inner'], x[:, :8], lambda plan: plan['baseline'], {})
    flags = scores >= .5
    print(metrics(y, flags))
    chosen = set()
    queue = []
    for name, mask in [('fn', (y == 1) & ~flags), ('fp', (y == 0) & flags),
                       ('watermark', np.array([rows[i]['address'] for i in ids]) & (y != 1)),
                       ('unknown', y < 0), ('small', np.array([rows[i]['small'] for i in ids]))]:
        print(name, Counter(rows[i]['type'] for i in ids[mask]))
        count = 0
        for i in np.random.default_rng(SEED).permutation(ids[mask]):
            family = rows[i]['family']
            if family in chosen or int(i) in dict(data['votes']):
                continue
            chosen.add(family)
            queue.append([int(i), name])
            count += 1
            if count == 24:
                break
    write(work / 'extra.json', queue)
    print(Counter(k for _, k in queue))


def training(plan, rows, old, extra, config):
    if config.get('baseline'):
        return plan['baseline']
    votes = {i: old[i] for i in plan['teachers']}
    if config.get('extra'):
        votes.update(extra)
    samples = []
    for i, y in plan['train']:
        v = votes.get(i)
        if y < 0:
            if v not in ('A', 'B', 'C') or y == -2:
                continue
            samples.append((i, int(v == 'A'), config.get('teacher', .5)))
        else:
            conflict = v in ('A', 'B', 'C') and int(v == 'A') != y
            samples.append((i, y, .25 if conflict else 1.))
    # Unlabelled background regularises candidate volume, never becomes evaluation truth.
    if config.get('background'):
        for i, y in plan['train']:
            if y == -1 and votes.get(i) not in ('A', 'B', 'C'):
                samples.append((i, 0, config['background']))
    copies = Counter(rows[i]['copy'] for i, _, _ in samples)
    families = Counter((rows[i]['family'], y) for i, y, _ in samples)
    return [(i, y, w * (config.get('pos', 1) if y else 1)
             / copies[rows[i]['copy']] ** .5
             / families[rows[i]['family'], y] ** config.get('power', .5))
            for i, y, w in samples]


def matrix(x, config):
    return x[:, :{'base': 8, 'shape': 28, 'joint': 1052}[config['kind']]]


def candidates():
    for kind in ('base', 'shape', 'joint'):
        yield dict(kind=kind, baseline=True)
        for extra in (False, True):
            yield dict(kind=kind, extra=extra)
        if kind != 'base':
            for power in (0, .75):
                for pos in (1, 2):
                    yield dict(kind=kind, extra=True, power=power, pos=pos, leaf=2, trees=90)


    for kind in ('shape', 'joint'):
        for weight in (.02, .2, 1.):
            for power in (.25, .75):
                yield dict(kind=kind, extra=True, power=power, background=weight, leaf=3, trees=90)


    for weight in (.005, .01, .04, .08):
        for power in (.25, .5, .75):
            yield dict(kind='shape', extra=True, power=power, background=weight, leaf=2, trees=120)


def evaluate_inner(work, data, rows, x):
    extra = dict(read(work / 'extra-votes.json'))
    if not set(extra) <= {i for i, _ in data['final']['train']}:
        raise ValueError('held-out vote')
    old = dict(data['votes'])
    ranking = []
    for config in candidates():
        def sample(plan):
            return training(plan, rows, old, extra, config)
        ids, y, scores = out_of_fold(data['inner'], matrix(x, config), sample, config)
        small = np.array([rows[i]['small'] for i in ids])
        for threshold in (.5, select(y, scores)):
            pred = scores >= threshold
            report = metrics(y, pred)
            tiny = metrics(y[small], pred[small])
            ranking.append(dict(config=config, threshold=threshold, all=report, small=tiny))
            print(len(ranking), round(threshold, 6), report['fp'], report['fn'],
                  tiny['fp'], tiny['fn'], report['flagged'])
    write(work / 'ranking.json', ranking)


def node(tree):
    if 'leaf_value' in tree:
        return tree['leaf_value']
    if tree['decision_type'] != '<=':
        raise ValueError('categorical splits unsupported')
    return [tree['split_feature'], tree['threshold'], node(tree['left_child']), node(tree['right_child'])]


def priority(row):
    m, small = row['all'], row['small']
    floor = min(m['p'] or 0, m['r'] or 0)
    protected = min(small['p'] or 0, small['r'] or 0) >= .95
    return m['passed'], protected, -m['flagged'] if m['passed'] else floor, floor


def lock(work, data, rows, x):
    winner = max(read(work / 'ranking.json'), key=priority)
    config = winner['config']
    sample = training(data['final'], rows, dict(data['votes']), dict(read(work / 'extra-votes.json')), config)
    inputs = matrix(x, config)
    pair = fit(inputs, sample, config)
    scaler, booster = pair
    model = dict(version=1, kind=config['kind'], threshold=winner['threshold'],
                 mean=scaler.mean_.tolist(), scale=scaler.scale_.tolist(),
                 trees=[node(t['tree_structure']) for t in booster.dump_model()['tree_info']])
    if (work / 'lock.json').exists():
        raise FileExistsError('use a fresh directory')
    write(work / 'forest.json', model)
    write(work / 'lock.json', winner)
    write(work / 'scores.json', predict(pair, inputs).tolist())


def interval(ids, y, flags, rows):
    families, index = np.unique([rows[i]['family'] for i in ids], return_inverse=True)
    totals = np.zeros((len(families), 3))
    np.add.at(totals, index, np.array([(y == 1) & flags, (y >= 0) & flags, y == 1]).T)
    rng = np.random.default_rng(SEED)
    samples = np.array([totals[rng.integers(len(totals), size=len(totals))].sum(axis=0) for _ in range(2000)])
    def bounds(d):
        keep = samples[:, d] > 0
        return np.quantile(samples[keep, 0] / samples[keep, d], [.025, .975]).tolist() if keep.any() else None
    return dict(families=len(families), positive=int((totals[:, 2] > 0).sum()), p=bounds(1), r=bounds(2))


def historical_baseline(data, x):
    results = {}
    targets, flags = [], []
    for plan in data['history'] + [data['old']]:
        pair = fit(x[:, :8], plan['baseline'], {})
        a, b = np.array(plan['valid']).T
        scores = predict(pair, x[a, :8])
        order = np.argsort(-scores)
        s, t = scores[order], b[order]
        ends = np.r_[s[1:] != s[:-1], True]
        f1 = 2 * np.cumsum(t == 1) / ((t == 1).sum() + np.cumsum(t >= 0))
        threshold = s[ends][f1[ends].argmax()]
        a, b = np.array(plan['test']).T
        decisions = predict(pair, x[a, :8]) >= threshold
        if plan is data['old']:
            keep = ~np.isin(a, data['large'])
            results['old'] = metrics(b, decisions)
            results['removed'] = metrics(b[keep], decisions[keep])
        else:
            flags.extend(decisions)
            targets.extend(b)
    results['cv'] = metrics(np.array(targets), np.array(flags))
    return results


def evaluate(work, data, rows, x):
    winner = read(work / 'lock.json')
    threshold, config = winner['threshold'], winner['config']
    scores = np.array(read(work / 'scores.json'))
    final = data['final']
    ids, y = np.array(final['test']).T
    pred = scores[ids] >= threshold
    baseline = fit(x[:, :8], final['baseline'], {})
    diff = (predict(baseline, x[ids, :8]) >= .5) != pred
    results = {'audit': final['audit'], 'all': metrics(y, pred),
               'interval': interval(ids, y, pred, rows), 'fixed': metrics(y, scores[ids] >= .5),
               'disagree': metrics(y[diff], pred[diff])}
    small = np.array([rows[i]['small'] for i in ids])
    results['small'] = metrics(y[small], pred[small])
    queue = []
    for name, mask in [('disagree', diff), ('flagged', (y < 0) & pred), ('silent', (y < 0) & ~pred),
                       ('positive', y == 1), ('negative', y == 0)]:
        pool = ids[mask & (~diff if name != 'disagree' else True)]
        results['pool_' + name] = len(pool)
        queue.extend([int(i), name] for i in np.random.default_rng(SEED).permutation(pool)[:24])
    write(work / 'blind.json', queue)
    write(work / 'confirm.json', results)
    # Separate refits below are diagnostics only. Never feed new votes to historical folds.
    known = data['known']
    tr = {rows[i]['family'] for i, _ in known['train']}
    seen = [(i, t) for i, t in known['test'] if rows[i]['family'] in tr]
    if seen:
        a, b = np.array(seen).T
        sample = training(known, rows, dict(data['votes']), {}, config)
        inputs = matrix(x, config)
        results['known'] = metrics(b, predict(fit(inputs, sample, config), inputs[a]) >= threshold)
    flags, targets, indices = [], [], []
    for plan in data['history'] + [data['old']]:
        inputs = matrix(x, config)
        a, b = np.array(plan['test']).T
        sample = training(plan, rows, dict(data['votes']), {}, config)
        pair = fit(inputs, sample, config)
        decisions = predict(pair, inputs[a]) >= threshold
        if plan is data['old']:
            keep = ~np.isin(a, data['large'])
            results['old'] = metrics(b, decisions)
            results['removed'] = metrics(b[keep], decisions[keep])
        else:
            flags.extend(decisions)
            targets.extend(b)
            indices.extend(a)
    small = np.array([rows[i]['small'] for i in indices])
    b, decisions = np.array(targets), np.array(flags)
    results['baseline'] = historical_baseline(data, x)
    results['cv'] = metrics(b, decisions)
    results['cvSmall'] = metrics(b[small], decisions[small])
    results['cvInterval'] = interval(indices, b, decisions, rows)
    write(work / 'results.json', results)


if __name__ == '__main__':
    os.umask(0o077)
    work = Path(sys.argv[2])
    data, rows, x = load(work / 'data.json')
    if sys.argv[1] == 'diagnose':
        diagnose(work, data, rows, x)
    elif sys.argv[1] == 'search':
        evaluate_inner(work, data, rows, x)
    elif sys.argv[1] == 'lock':
        lock(work, data, rows, x)
    elif sys.argv[1] == 'evaluate':
        evaluate(work, data, rows, x)
