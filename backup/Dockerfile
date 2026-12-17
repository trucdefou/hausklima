FROM python:3.12-alpine
RUN apk add --no-cache restic mount
WORKDIR /app
COPY *.py ./
ENTRYPOINT ["python", "-u", "backup.py"]
