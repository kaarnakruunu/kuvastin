FROM python:3.14-slim
# rasterio (used by Ridgehop) needs libexpat, which the slim image lacks
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/app
COPY requirements.txt requirements-ridgehop.txt ./
RUN pip install --no-cache-dir -r requirements.txt \
 && python -m venv .venv-ridgehop \
 && .venv-ridgehop/bin/pip install --no-cache-dir -r requirements-ridgehop.txt
COPY app/ app/
COPY content/ content/
COPY web/ web/
RUN useradd --uid 1000 --create-home site && mkdir data && chown site data
USER site
VOLUME /srv/app/data
EXPOSE 8768
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8768/', timeout=8)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8768", "--no-access-log"]
