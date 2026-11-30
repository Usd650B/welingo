FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends libasound2 libssl3 ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /service
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY *.py ./
USER 65532:65532
EXPOSE 8080
CMD ["sh","-c","exec uvicorn main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1"]

