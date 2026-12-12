import hashlib
import json
import os
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager, closing
from pathlib import Path
from typing import Literal

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, Depends, FastAPI, HTTPException, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from typing import Annotated

ROOT = Path(__file__).resolve().parent
DATABASE = Path(os.environ.get("AFISHA_DB", ROOT / "data" / "afisha.sqlite3"))
hasher = PasswordHasher()
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


def connect():
    db = sqlite3.connect(DATABASE, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db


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
        rows = json.loads((ROOT / "data/events.json").read_text(encoding="utf-8"))
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM events LIMIT 1").fetchone():
            db.executemany("""INSERT INTO events VALUES
                (:id,:slug,:title,:image,:alt,:date,:time,:category,:venue,:address,
                 :price,:terms,:intro,:description,:extra)""", rows)
        else:
            db.executemany("UPDATE events SET date=:date WHERE slug=:slug AND date<>:date", rows)


@asynccontextmanager
async def lifespan(app):
    initialize()
    yield


app = FastAPI(lifespan=lifespan)
secure_cookie = {"0": False, "1": True}[os.getenv("COOKIE_SECURE", "0")]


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


@app.get("/api/events")
def events(db: DB):
    return [dict(row) for row in db.execute("SELECT * FROM events ORDER BY id")]


@app.get("/api/events/{event_id}")
def event(event_id: int, db: DB):
    row = db.execute("SELECT * FROM events WHERE id=?", (event_id,)).fetchone()
    if not row:
        raise HTTPException(404, "Мероприятие не найдено.")
    return dict(row)


@app.post("/api/register", status_code=201)
def register(data: Registration, db: DB):
    try:
        with db:
            db.execute("INSERT INTO users(name,email,password_hash) VALUES(?,?,?)",
                       (data.name, data.email.lower(), hasher.hash(data.password)))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Этот email уже зарегистрирован.")
    return {"message": "Аккаунт создан. Теперь можно войти."}


@app.post("/api/login")
def login(data: Login, response: Response, db: DB, session: str = Cookie(default="")):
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
    return [dict(row) for row in db.execute("""SELECT e.* FROM events e JOIN favorites f
        ON e.id=f.event_id WHERE f.user_id=? ORDER BY f.id""", (current["id"],))]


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
def feedback(data: Message, db: DB):
    with db:
        db.execute("INSERT INTO feedback(name,email,topic,message) VALUES(?,?,?,?)",
                   (data.name, data.email, data.topic, data.message))
    return {"message": "Спасибо! Сообщение сохранено."}


for folder in ["js", "css", "images", "events"]:
    app.mount("/"+folder, StaticFiles(directory=ROOT / folder), name=folder)


@app.get("/")
def home():
    return FileResponse(ROOT / "index.html")


@app.get("/{page}.html")
def page_file(page: str):
    if page not in {"index", "catalog", "contacts", "about", "favorites"}:
        raise HTTPException(404)
    return FileResponse(ROOT / (page+".html"))




