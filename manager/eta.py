"""Manager-only duration models, worker calibration and live progress estimates."""

import asyncio
import json
import math
import tempfile
from collections import defaultdict, deque
from pathlib import Path
from statistics import fmean

from catboost import CatBoostError, CatBoostRegressor

from .logs import log

FAMILIES = {
    "video": "svtav1",
    "photo": "svtav1-photo",
    "audio": "audio",
    "whisper": "whisper-cpu",
    "llm": "llm",
}


def photo_features(task, benchmark):
    args = task["args"]
    for image in task["input"]:
        width, height = image["width"], image["height"]
        yield (
            [width, height, image["size"], args["crf"], args["cpu_used"], benchmark],
            max(1, width * height),
        )


def features(phase, task, worker, translator):
    """Return numeric predictors and the work units for the rate target."""
    if phase == "llm":
        size = task["input_bytes"]
        return [size, translator.max_input, translator.max_tokens, translator.temperature], max(
            1, size
        )
    files = task["input"]
    args = task["args"]
    duration = sum(item["duration"] for item in files) - args["trim_start"] - args["trim_end"]
    if phase == "whisper":
        return [
            duration,
            translator.max_context,
            translator.max_length_segment,
            int(bool(worker["config"]["vad_model"])),
        ], duration
    size = sum(item["size"] for item in files)
    if phase == "video":
        pixels = sum(item["width"] * item["height"] for item in files)
        frames = duration * max(1, files[0]["frame_rate"])
        return [
            frames,
            pixels / len(files),
            size,
            args["video_br"],
            task["settings"]["preset"],
            task["settings"]["lookahead"],
            int("10" in args["pix_fmt"]),
        ], frames
    return [duration, len(files), size, max(f["audio_bit_rate"] for f in files)], duration


def fallback(phase, x, units, benchmark):
    if not benchmark:
        return 0
    # Benchmark is frames/s at 640x360, preset 8.
    if phase == "video":
        return units * x[1] / (640 * 360) * 1.35 ** (8 - x[4]) / benchmark
    if phase == "photo":
        return units / (640 * 360) * 1.35 ** (8 - x[4]) / benchmark
    if phase == "audio":
        return units / (4 * benchmark)
    return 0


def fit(rows):
    x = [json.loads(r["features"]) for r in rows]
    y = [math.log(r["seconds"] / r["units"]) for r in rows]
    # Identical inputs have no possible tree split.
    if all(v == x[0] for v in x):
        mean = fmean(y)
        return mean, json.dumps(mean).encode()
    model = CatBoostRegressor(
        iterations=120,
        depth=5,
        learning_rate=0.06,
        loss_function="RMSE",
        random_seed=42,
        thread_count=2,
        verbose=False,
        allow_writing_files=False,
        allow_const_label=True,
    )
    model.fit(x, y)
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "model.cbm"
        model.save_model(str(path))
        return model, path.read_bytes()


def predict(model, vectors):
    if isinstance(model, float):
        return [model] * len(vectors)
    return model.predict(vectors, thread_count=1)


class FFmpegETA:
    """Predict the finish on the worker's pause-free phase clock."""

    def __init__(self):
        self.short = deque([(0.0, 0.0)])
        self.long = deque([(0.0, 0.0)])
        self.finish = None
        self.updated_at = 0.0

    @staticmethod
    def window_rate(samples, elapsed, fraction, window):
        samples.append((elapsed, fraction))
        span = min(elapsed, window)
        start = elapsed - span
        # Interpolate progress at the boundary between the two oldest samples.
        while len(samples) > 2 and samples[1][0] <= start:
            samples.popleft()
        t0, p0 = samples[0]
        t1, p1 = samples[1]
        at_start = p0 + (p1 - p0) * ((start - t0) / (t1 - t0))
        return (fraction - at_start) / span

    def remaining(self, elapsed, fraction, estimate):
        if fraction >= 1:
            return 0.0
        last_time, last_fraction = self.short[-1]
        # A stall consumes active time in both windows; a pause does not.
        if elapsed > last_time and fraction >= last_fraction:
            short = self.window_rate(self.short, elapsed, fraction, 13.0)
            long = self.window_rate(self.long, elapsed, fraction, 130.0)
            rate = 0.13 * short + 0.87 * long
            if rate > 0:
                predicted = elapsed + (1 - fraction) / rate
                if self.finish is None:
                    self.finish = predicted
                else:
                    alpha = -math.expm1(-(elapsed - self.updated_at) / 33.0)
                    self.finish += alpha * (predicted - self.finish)
                self.updated_at = elapsed
        if self.finish is None:
            return (1 - fraction) * estimate
        return max(0.0, self.finish - elapsed)


class Estimator:
    def __init__(self, db):
        self.db = db
        self.models = {}
        self.counts = {}
        self.residuals = defaultdict(lambda: [0, 0.0])
        self.pending = set()
        self.live = {}
        self.providers = None
        for row in db.execute("SELECT * FROM eta_models"):
            key = row["family"], row["provider"]
            data = row["model"]
            try:
                model = (
                    CatBoostRegressor().load_model(blob=data)
                    if data.startswith(b"CBM1")
                    else float(data)
                )
            except (ValueError, CatBoostError):
                log.warning("Rebuilding unreadable ETA model %s", key, exc_info=True)
                continue
            self.models[key] = model
            self.counts[key] = row["count"]
        for family, provider in db.execute("SELECT DISTINCT family,provider FROM model_history"):
            key = family, provider
            self.recalibrate(key)
            self.pending.add(key)

    def providers_changed(self, pool):
        providers = {
            device: (w["provider"], w["auto"]) for device, w in pool.items() if "llm" in w["kinds"]
        }
        if self.providers is not None:
            for device, identity in providers.items():
                if self.providers.get(device) != identity:
                    key = "llm", identity[0]
                    self.counts.pop(key, None)
                    self.pending.add(key)
        self.providers = providers

    def estimate(self, phase, task, worker, translator):
        if phase == "whisper" and worker["accelerated"]:
            return {"seconds": 0}
        family = FAMILIES[phase]
        benchmark = worker["benchmark"]
        provider = worker["provider"] if phase == "llm" else ""
        if phase == "photo":
            samples = list(photo_features(task, benchmark))
        else:
            x, units = features(phase, task, worker, translator)
            if phase in ("video", "audio"):
                x.append(benchmark)
            samples = [(x, units)]
        key = family, provider
        if key in self.models:
            rates = predict(self.models[key], [x for x, _ in samples])
            correction = 0
            if phase != "llm":
                count, total = self.residuals[key, worker["id"]]
                correction = total / (4 + count)
            times = [
                units * math.exp(rate + correction)
                for (_, units), rate in zip(samples, rates, strict=True)
            ]
        else:
            times = [fallback(phase, x, units, benchmark) for x, units in samples]
        if phase == "photo":
            return dict(
                family=family,
                provider=provider,
                benchmark=benchmark,
                photos=times,
                seconds=sum(times),
            )
        x, units = samples[0]
        return dict(family=family, provider=provider, features=x, units=units, seconds=times[0])

    def recalibrate(self, key):
        if key not in self.models or key[0] == "llm":
            return
        for index in list(self.residuals):
            if index[0] == key:
                del self.residuals[index]
        cursor = self.db.execute("SELECT * FROM model_history WHERE family=? AND provider=?", key)
        while rows := cursor.fetchmany(1024):
            self.calibrate(key, rows)

    def calibrate(self, key, rows):
        rates = predict(self.models[key], [json.loads(row["features"]) for row in rows])
        for row, rate in zip(rows, rates, strict=True):
            stats = self.residuals[key, row["device"]]
            stats[0] += 1
            stats[1] += math.log(row["seconds"] / row["units"]) - rate

    def record(self, device, estimate, seconds, *, photo_task=None):
        if "family" not in estimate:
            return
        key = estimate["family"], estimate["provider"]
        if photo_task is not None:
            if len(seconds) != len(photo_task["input"]):
                log.warning("Skipping incomplete photo timings from worker %s", device)
                return
            # Reuse the benchmark captured at dispatch, not a later inventory reading.
            samples = photo_features(photo_task, estimate["benchmark"])
            timings = seconds
        else:
            if seconds <= 0:
                return
            samples = [(estimate["features"], estimate["units"])]
            timings = [seconds]
        rows = [
            dict(
                family=key[0],
                provider=key[1],
                device=device,
                features=json.dumps(x),
                seconds=elapsed,
                units=units,
            )
            for (x, units), elapsed in zip(samples, timings, strict=True)
        ]
        self.db.executemany(
            """INSERT INTO model_history VALUES
                         (:family,:provider,:device,:features,:seconds,:units)""",
            rows,
        )
        if key in self.models and key[0] != "llm":
            self.calibrate(key, rows)
        self.pending.add(key)

    async def train(self, refresh):
        while True:
            if not self.pending:
                await asyncio.sleep(1)
                continue
            key = self.pending.pop()
            count = self.db.execute(
                "SELECT COUNT(*) FROM model_history WHERE family=? AND provider=?", key
            ).fetchone()[0]
            if count < 30 or count * 100 < self.counts.get(key, 0) * 133:
                continue
            rows = self.db.execute(
                "SELECT * FROM model_history WHERE family=? AND provider=?", key
            ).fetchall()
            try:
                log.debug("Training ETA model %s with %d observations", key, count)
                model, blob = await asyncio.to_thread(fit, rows)
            except Exception:
                log.exception("Training failed for %s; retaining previous estimates", key)
                continue
            self.models[key] = model
            self.counts[key] = count
            self.recalibrate(key)
            with self.db:
                self.db.execute("REPLACE INTO eta_models VALUES(?,?,?,?)", (*key, count, blob))
                refresh()

    def remaining(self, row, report):
        plan = json.loads(row["estimate"])
        phase = report.phase
        seconds = plan[phase]["seconds"]
        tail = plan["whisper"]["seconds"] if phase == "audio" else 0
        if phase == "llm":
            return max(0, seconds - report.seconds)
        fraction = report.progress / 100
        if phase == "photo" and seconds:
            photos = plan[phase]["photos"]
            completed = round(fraction * len(photos))
            fraction = sum(photos[:completed]) / seconds
        key = report.lease, phase
        if phase in ("video", "audio"):
            if key not in self.live:
                self.live[key] = FFmpegETA()
            return tail + self.live[key].remaining(report.seconds, fraction, seconds)
        last, elapsed, rate = self.live.get(key, (0, 0, 0))
        if report.seconds > elapsed and fraction > last:
            sample = (fraction - last) / (report.seconds - elapsed)
            rate = 0.3 * sample + 0.7 * rate if rate else sample
            self.live[key] = fraction, report.seconds, rate
        return (1 - fraction) * (1 / rate if rate else seconds)
