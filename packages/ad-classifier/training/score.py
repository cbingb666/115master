"""Score numeric features with locally exported LightGBM trees."""
import json
import sys

import numpy as np
from lightgbm import Booster

data = json.load(sys.stdin)
matrix = np.asarray(data["matrix"], dtype=np.float64)
scores = {}
for kind, features in (("combined", matrix), ("structure", matrix[:, 256:])):
    model = data[kind]
    scaled = (features - model["mean"]) / model["scale"]
    scores[kind] = Booster(model_str=model["booster"]).predict(scaled, num_threads=1).tolist()
json.dump(scores, sys.stdout, allow_nan=False)
