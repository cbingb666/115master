"""Fit one feature matrix. Keep model selection and export checks in TypeScript."""
import json
import sys
import warnings

import numpy as np
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LogisticRegression
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from sklearn.utils.class_weight import compute_sample_weight

warnings.simplefilter("error", ConvergenceWarning)
data = json.load(sys.stdin)
seed = data["seed"]
y = np.asarray(data["labels"])
weight = compute_sample_weight("balanced", y)
if "weights" in data:
    weight *= np.asarray(data["weights"])
matrix = np.asarray(data["matrix"], dtype=np.float64)
scaler = StandardScaler().fit(matrix[:len(y)])
x = scaler.transform(matrix)
train = x[:len(y)]
models = {"linear": LogisticRegression(max_iter=1000, random_state=seed)}
if data["compare"] or data.get("tree"):
    from lightgbm import LGBMClassifier

    if data["compare"]:
        models["mlp"] = MLPClassifier(
            hidden_layer_sizes=(16,), solver="lbfgs", random_state=seed, max_iter=1000,
        )
    models["tree"] = LGBMClassifier(
        n_estimators=60, num_leaves=7, min_child_samples=5,
        random_state=seed, n_jobs=1, verbosity=-1,
    )

results = {}
for kind, model in models.items():
    model.fit(train, y, sample_weight=weight)
    if kind == "tree":
        params = {"booster": model.booster_.model_to_string()}
        scores = model.booster_.predict(x[len(y):])
    elif kind == "mlp":
        params = {"weights": [a.tolist() for a in model.coefs_],
                  "bias": [b.tolist() for b in model.intercepts_],
                  "activation": "relu"}
        scores = model.predict_proba(x[len(y):])[:, 1]
    else:
        params = {"weights": model.coef_[0].tolist(), "bias": model.intercept_[0]}
        scores = model.predict_proba(x[len(y):])[:, 1]
    results[kind] = {"params": params, "scores": scores.tolist()}

json.dump({"mean": scaler.mean_.tolist(), "scale": scaler.scale_.tolist(),
           "models": results}, sys.stdout, allow_nan=False)
