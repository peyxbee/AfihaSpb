import hashlib
import ipaddress
import json
import math
import os
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager, closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from threading import Lock
from typing import Literal
from urllib.parse import urlencode
from urllib.request import ProxyHandler, Request as URLRequest, build_opener, getproxies, urlopen

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from typing import Annotated

ROOT = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("AFISHA_DB", ROOT / "data" / "afisha.sqlite3"))
EVENTS = json.loads((ROOT / "data/events.json").read_text(encoding="utf-8"))
EVENT_OFFSETS = {event["slug"]: event["dayOffset"] for event in EVENTS}
MOSCOW = timezone(timedelta(hours=3))
ADMIN_TOKEN_FILE = DATABASE.with_name(".afisha-admin.key")
hasher = PasswordHasher()
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


def connect():
    db = sqlite3.connect(DATABASE, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


def dated_events(rows):
    today = datetime.now(MOSCOW).date()
    result = []
    for row in rows:
        event = dict(row)
        offset = EVENT_OFFSETS.get(event["slug"])
        if offset is not None:
            event["date"] = (today + timedelta(days=offset)).isoformat()
        result.append(event)
    return result


def initialize():
    DATABASE.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as db, db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS events (
              id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
              image TEXT NOT NULL, alt TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
              category TEXT NOT NULL, venue TEXT NOT NULL, address TEXT NOT NULL,
              price INTEGER NOT NULL CHECK(price >= 0), terms TEXT NOT NULL,
              intro TEXT NOT NULL, description TEXT NOT NULL, extra TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS users (
              id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
              password_hash TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS sessions (
              token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
              expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS favorites (
              id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
              event_id INTEGER NOT NULL REFERENCES events(id), UNIQUE(user_id,event_id));
            CREATE TABLE IF NOT EXISTS feedback (
              id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL,
              topic TEXT NOT NULL, message TEXT NOT NULL);
        """)
        db.execute("BEGIN IMMEDIATE")
        if "created_at" not in {row["name"] for row in db.execute("PRAGMA table_info(feedback)")}:
            db.execute("ALTER TABLE feedback ADD COLUMN created_at INTEGER")
        db.execute("CREATE INDEX IF NOT EXISTS feedback_email_created ON feedback(lower(email), created_at)")
        db.execute("""CREATE TABLE IF NOT EXISTS rate_requests (
            action TEXT NOT NULL, client TEXT NOT NULL, created_at INTEGER NOT NULL
        )""")
        db.execute("CREATE INDEX IF NOT EXISTS rate_requests_time ON rate_requests(created_at)")
        db.execute("""CREATE INDEX IF NOT EXISTS rate_requests_client
            ON rate_requests(action, client, created_at)""")
        if not db.execute("SELECT 1 FROM events LIMIT 1").fetchone():
            db.executemany("""INSERT INTO events VALUES
                (:id,:slug,:title,:image,:alt,:date,:time,:category,:venue,:address,
                 :price,:terms,:intro,:description,:extra)""", dated_events(EVENTS))


@asynccontextmanager
async def lifespan(app):
    initialize()
    yield


app = FastAPI(lifespan=lifespan)
secure_cookie = os.getenv("COOKIE_SECURE", "0").strip().lower() in {"1", "true", "yes"}
feedback_bearer = HTTPBearer(auto_error=False)
trust_pythonanywhere_proxy = os.getenv("AFISHA_TRUST_PYTHONANYWHERE_PROXY") == "1"


@app.get("/health")
def health():
    with closing(connect()) as db:
        db.execute("SELECT id FROM events LIMIT 1").fetchone()
    return {"status": "ok"}


@app.exception_handler(RequestValidationError)
async def invalid_input(request, error):
    # Возвращаем имена полей без содержимого формы и пароля.
    fields = [str(issue["loc"][-1]) for issue in error.errors()]
    return JSONResponse({"detail": "Проверьте поля: " + ", ".join(fields)}, status_code=422)


def database():
    with closing(connect()) as db:
        yield db


DB = Annotated[sqlite3.Connection, Depends(database)]


def enforce_rate(db, request, action, limit, window):
    now = int(time.time())
    client = request.client.host if request.client else "unknown"
    if trust_pythonanywhere_proxy:
        try:
            # PythonAnywhere выставляет этот заголовок на своём балансировщике.
            client = str(ipaddress.ip_address(request.headers.get("X-Real-IP", "")))
        except ValueError:
            pass
    with db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM rate_requests WHERE created_at<=?", (now - 3600,))
        count, oldest = db.execute("""SELECT COUNT(*), MIN(created_at) FROM rate_requests
            WHERE action=? AND client=? AND created_at>?""", (action, client, now - window)).fetchone()
        if count >= limit:
            raise HTTPException(429, "Слишком много запросов. Попробуйте позже.",
                                headers={"Retry-After": str(oldest + window - now)})
        db.execute("INSERT INTO rate_requests VALUES (?,?,?)", (action, client, now))


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class Registration(Login):
    name: Name


class Message(BaseModel):
    name: Name
    email: EmailStr
    topic: Literal["event", "suggestion", "feedback", "other"]
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


def digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


@app.get("/api/session")
def session_profile(db: DB, session: str = Cookie(default="")):
    record = db.execute("""SELECT u.id,u.name,u.email FROM users u JOIN sessions s
        ON s.user_id=u.id WHERE s.token_hash=? AND s.expires>?""",
        (digest(session), int(time.time()))).fetchone()
    return dict(record) if record else None


def user(record: Annotated[dict | None, Depends(session_profile)]):
    if record is None:
        raise HTTPException(401, "Войдите в аккаунт.")
    return dict(record)


User = Annotated[dict, Depends(user)]


def forecast_urlopen(request, timeout):
    socket_path = os.getenv("DOMAIN_SOCKET", "")
    if socket_path.startswith("/var/sockets/") and not getproxies().get("https"):
        # ASGI PythonAnywhere может не передавать HTTPS_PROXY в процесс сайта.
        proxy = ProxyHandler({"https": "http://proxy.server:3128"})
        return build_opener(proxy).open(request, timeout=timeout)
    return urlopen(request, timeout=timeout)


met_forecast_lock = Lock()
met_forecast_cache = (0, [])


def met_forecast(day):
    global met_forecast_cache
    with met_forecast_lock:
        expires, samples = met_forecast_cache
        if time.monotonic() >= expires:
            request = URLRequest(
                "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=59.94&lon=30.31",
                headers={"User-Agent": "AfihaSpb/1.0 https://peyxbee.pythonanywhere.com/"},
            )
            with forecast_urlopen(request, timeout=5) as response:
                samples = json.load(response)["properties"]["timeseries"]
            met_forecast_cache = (time.monotonic() + 3 * 3600, samples)

    readings = []
    for sample in samples:
        moment = datetime.fromisoformat(sample["time"]).astimezone(MOSCOW)
        if moment.date().isoformat() == day:
            value = sample["data"]["instant"]["details"].get("air_temperature")
            if isinstance(value, (int, float)) and math.isfinite(value):
                readings.append(value)
    return {
        "source": "MET Norway",
        "daily": {
            "time": [day],
            "temperature_2m_min": [min(readings, default=None)],
            "temperature_2m_max": [max(readings, default=None)],
        },
    }


@app.get("/api/weather/{forecast_date}")
def weather_forecast(forecast_date: date):
    offset = (forecast_date - datetime.now(MOSCOW).date()).days
    if not 0 <= offset < 16:
        raise HTTPException(422, "Дата вне доступного периода прогноза.")
    day = forecast_date.isoformat()
    query = urlencode({
        "latitude": "59.94", "longitude": "30.31", "timezone": "Europe/Moscow",
        "daily": "temperature_2m_min,temperature_2m_max",
        "start_date": day, "end_date": day,
    })
    try:
        with forecast_urlopen("https://api.open-meteo.com/v1/forecast?" + query, timeout=5) as response:
            data = json.load(response)
        daily = data["daily"]
        if daily["temperature_2m_min"][0] is not None and daily["temperature_2m_max"][0] is not None:
            return {"daily": daily}
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        pass
    try:
        return met_forecast(day)
    except (OSError, ValueError, KeyError, TypeError):
        raise HTTPException(502, "Погодные сервисы временно недоступны.")


@app.get("/api/events")
def events(db: DB):
    return dated_events(db.execute("SELECT * FROM events ORDER BY id"))


@app.get("/api/events/{event_id}")
def event(event_id: int, db: DB):
    row = db.execute("SELECT * FROM events WHERE id=?", (event_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Мероприятие не найдено.")
    return dated_events([row])[0]


@app.get("/api/events/by-slug/{slug}")
def event_by_slug(slug: str, db: DB):
    row = db.execute("SELECT * FROM events WHERE slug=?", (slug,)).fetchone()
    if row is None:
        raise HTTPException(404, "Мероприятие не найдено.")
    return dated_events([row])[0]


@app.post("/api/register", status_code=201)
def register(data: Registration, request: Request, db: DB):
    enforce_rate(db, request, "register", 5, 60)
    try:
        with db:
            db.execute("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)",
                       (data.name, data.email.lower(), hasher.hash(data.password)))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Этот email уже зарегистрирован.")
    return {"message": "Аккаунт создан. Теперь можно войти."}


@app.post("/api/login")
def login(data: Login, request: Request, response: Response, db: DB, session: str = Cookie(default="")):
    enforce_rate(db, request, "login", 10, 60)
    row = db.execute("SELECT * FROM users WHERE email=?", (data.email.lower(),)).fetchone()
    try:
        if row is None or not hasher.verify(row["password_hash"], data.password):
            raise VerifyMismatchError()
    except VerifyMismatchError:
        raise HTTPException(401, "Неверный email или пароль.")
    token = secrets.token_urlsafe(32)
    lifetime = 7 * 86400
    with db:
        db.execute("DELETE FROM sessions WHERE expires<=? OR token_hash=?", (int(time.time()), digest(session)))
        db.execute("INSERT INTO sessions VALUES(?,?,?)", (digest(token), row["id"], int(time.time())+lifetime))
    response.set_cookie("session", token, secure=secure_cookie, httponly=True, samesite="strict", max_age=lifetime)
    return {"name": row["name"]}


@app.post("/api/logout", status_code=204)
def logout(db: DB, current: User, session: str = Cookie(default="")):
    with db:
        db.execute("DELETE FROM sessions WHERE token_hash=?", (digest(session),))
    response = Response(status_code=204)
    response.delete_cookie("session", secure=secure_cookie, httponly=True, samesite="strict")
    return response


@app.get("/api/me")
def profile(current: User):
    return current


@app.get("/api/favorites")
def favorites(db: DB, current: User):
    return dated_events(db.execute("""SELECT e.* FROM events e JOIN favorites f
        ON e.id=f.event_id WHERE f.user_id=? ORDER BY f.id""", (current["id"],)))


@app.put("/api/favorites/{event_id}", status_code=204)
def add_favorite(event_id: int, db: DB, current: User):
    event(event_id, db)
    with db:
        db.execute("""INSERT INTO favorites(user_id,event_id) VALUES(?,?)
            ON CONFLICT(user_id,event_id) DO NOTHING""", (current["id"], event_id))
    return Response(status_code=204)


@app.delete("/api/favorites/{event_id}", status_code=204)
def remove_favorite(event_id: int, db: DB, current: User):
    with db:
        db.execute("DELETE FROM favorites WHERE user_id=? AND event_id=?", (current["id"], event_id))
    return Response(status_code=204)


@app.post("/api/feedback", status_code=201)
def feedback(data: Message, request: Request, db: DB):
    enforce_rate(db, request, "feedback", 30, 3600)
    email = data.email.lower()
    now = int(time.time())
    with db:
        db.execute("BEGIN IMMEDIATE")
        count, oldest = db.execute("""SELECT COUNT(*), MIN(created_at) FROM feedback
            WHERE lower(email)=? AND created_at>?""", (email, now - 3600)).fetchone()
        if count >= 5:
            raise HTTPException(429, "С этого email уже отправлено пять сообщений за час.",
                                headers={"Retry-After": str(oldest + 3600 - now)})
        db.execute("INSERT INTO feedback(name,email,topic,message,created_at) VALUES(?,?,?,?,?)",
                   (data.name, email, data.topic, data.message, now))
    return {"message": "Спасибо! Сообщение сохранено."}


@app.get("/api/admin/feedback")
def admin_feedback(
    db: DB,
    response: Response,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(feedback_bearer)],
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=2**63 - 1)] = 0,
):
    admin_token = os.getenv("AFISHA_ADMIN_TOKEN", "").strip()
    if not admin_token and credentials is not None:
        try:
            admin_token = ADMIN_TOKEN_FILE.read_text(encoding="ascii").strip()
        except (OSError, UnicodeError):
            pass
    if not admin_token or credentials is None or not secrets.compare_digest(
        credentials.credentials.encode(), admin_token.encode()
    ):
        raise HTTPException(401, "Требуется токен администратора.", headers={"WWW-Authenticate": "Bearer", "Cache-Control": "no-store"})
    response.headers["Cache-Control"] = "no-store"
    return [dict(row) for row in db.execute("""SELECT id,name,email,topic,message,created_at
        FROM feedback ORDER BY id DESC LIMIT ? OFFSET ?""", (limit, offset))]


for folder in ["js", "css", "images"]:
    app.mount("/"+folder, StaticFiles(directory=ROOT / folder), name=folder)


@app.get("/events/{slug}", include_in_schema=False)
def event_page(slug: str, db: DB):
    # Старые закладки на /events/slug.html ведут на тот же материал.
    canonical_slug = slug.removesuffix(".html")
    event_by_slug(canonical_slug, db)
    if slug != canonical_slug:
        return RedirectResponse("/events/" + canonical_slug, status_code=308)
    return FileResponse(ROOT / "event.html")


@app.get("/admin", include_in_schema=False)
def admin_page():
    return FileResponse(ROOT / "admin.html", headers={"X-Robots-Tag": "noindex", "Cache-Control": "no-store"})


@app.get("/")
def home():
    return FileResponse(ROOT / "index.html")


@app.get("/{page}.html")
def page_file(page: str):
    if page not in {"index", "catalog", "contacts", "about", "favorites"}:
        raise HTTPException(404)
    return FileResponse(ROOT / (page+".html"))




