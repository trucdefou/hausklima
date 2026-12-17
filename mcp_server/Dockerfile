FROM python:3.12-slim
RUN pip install --no-cache-dir mcp==2.3.0 uvicorn==0.58.0
WORKDIR /app
COPY *.py ./
USER 1000:1000
CMD ["python", "-u", "server.py"]
