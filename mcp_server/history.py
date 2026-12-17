"""Time ranges and averages of the stored readings."""
from datetime import datetime, timedelta

MAX_ROWS = 600   # agents have a limited context
BUCKET_CHARS = {"hour": 13, "day": 10}   # length of the part of an ISO date shared by the rows of a bucket


def time_range(since, until, default_days):
    """ISO dates in local time. A day without time covers it whole; without 'since', the last default_days."""
    def parse(value, end):
        try:
            moment = datetime.fromisoformat(value)
        except ValueError:
            raise ValueError(f"Invalid date: {value!r}. Use YYYY-MM-DD or YYYY-MM-DDTHH:MM in local time") from None
        if moment.tzinfo:
            moment = moment.astimezone().replace(tzinfo=None)
        return moment + timedelta(days=1, seconds=-1) if end and len(value) == 10 else moment
    end = parse(until, True) if until else datetime.now()
    start = parse(since, False) if since else end - timedelta(days=default_days)
    if start > end:
        raise ValueError("'since' is later than 'until'")
    return start.isoformat(timespec="seconds"), end.isoformat(timespec="seconds")


def summarize(data, id_column, names, measures, resolution):
    """Rows of {columns, rows} with the name of each sensor: as stored, or mean, minimum and maximum per hour or day."""
    index = {c: i for i, c in enumerate(data["columns"])}
    if resolution == "raw":
        columns = ["timestamp", "name"] + measures
        rows = [[r[index["timestamp"]], names.get(r[index[id_column]], r[index[id_column]])] + [r[index[m]] for m in measures]
                for r in data["rows"]]
    else:
        buckets = {}
        for r in data["rows"]:
            bucket = buckets.setdefault((r[index["timestamp"]][:BUCKET_CHARS[resolution]], r[index[id_column]]),
                                        {m: [] for m in measures})
            for m in measures:
                if r[index[m]] is not None:
                    bucket[m].append(r[index[m]])
        columns = [resolution, "name"] + [f"{m}_{s}" for m in measures for s in ("mean", "min", "max")]
        rows = [[when, names.get(id_, id_)] + [x for m in measures for x in
                ((round(sum(v[m]) / len(v[m]), 2), min(v[m]), max(v[m])) if v[m] else (None, None, None))]
                for (when, id_), v in sorted(buckets.items())]
    return limited(columns, rows)


def limited(columns, rows):
    """The most recent rows if there are too many, saying so."""
    out = {"columns": columns, "rows": rows[-MAX_ROWS:], "total_rows": len(rows)}
    if len(rows) > MAX_ROWS:
        out["truncated"] = f"Only the last {MAX_ROWS} rows: use a shorter range, fewer names or a coarser resolution"
    return out


def resolve(wanted, names, what):
    """Ids of the given names or ids; names is {id: name}."""
    by_name = {}
    for id_, name in names.items():
        by_name.setdefault(name.casefold(), []).append(id_)
    ids = []
    for w in wanted or []:
        found = [w] if w in names else by_name.get(w.strip().casefold())
        if not found:
            raise ValueError(f"Unknown {what}: {w!r}. Available: {', '.join(sorted(names.values()))}")
        ids += found
    return ids
