FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8000 AFISHA_DB=/state/data/afisha.sqlite3
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py manage.py *.html ./
COPY data/events.json data/events.json
COPY css/ css/
COPY js/ js/
COPY events/ events/
COPY images/ images/
RUN useradd --uid 10001 --no-create-home afisha && mkdir -p /state && chown afisha /state
WORKDIR /state
USER afisha
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/health', timeout=3).close()"
CMD ["python", "/app/manage.py", "serve"]
