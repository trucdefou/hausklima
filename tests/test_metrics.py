"""The search in the sorted readings gives the same as going through all of them."""
import random
from datetime import datetime, timedelta

START = datetime(2026, 1, 1)


def slow_interpolate(series, moment, index, gap):
    previous = [p for p in series if p[0] <= moment and p[index] is not None]
    following = [p for p in series if p[0] >= moment and p[index] is not None]
    if not previous or not following:
        return None
    a, b = previous[-1], following[0]
    if a[0] == b[0]:
        return a[index]
    if b[0] - a[0] > timedelta(minutes=gap):
        return None
    return a[index] + (b[index] - a[index]) * (moment - a[0]) / (b[0] - a[0])


def test_interpolate_matches_the_full_search():
    import app as metrics
    rnd = random.Random(1)
    for _ in range(300):
        minutes = sorted(rnd.sample(range(300), rnd.randrange(0, 12)))
        series = [(START + timedelta(minutes=m), rnd.choice([None, rnd.randrange(30)]), rnd.choice([None, 0, 50])) for m in minutes]
        for m in range(0, 300, 7):
            moment, index = START + timedelta(minutes=m), rnd.choice([1, 2])
            assert metrics.interpolate(series, moment, index) == slow_interpolate(series, moment, index, metrics.MAX_GAP_MINUTES)
