# Tests

```bash
docker run --rm -v "$PWD":/src:ro python:3.12-slim sh -c \
  'pip install -q -r /src/tests/requirements.txt && cp -r /src /tmp/w && cd /tmp/w && python -m pytest -q tests'
```

They use a temporary data directory and never touch `data/`.
