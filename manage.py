import argparse
import os
import secrets
from contextlib import closing

import uvicorn

from server import ADMIN_TOKEN_FILE, app, connect, hasher, initialize


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["serve", "demo", "admin-init"])
    args = parser.parse_args()
    if args.command == "serve":
        uvicorn.run(app, host=os.getenv("HOST", "0.0.0.0"), port=int(os.getenv("PORT", "8000")))
    elif args.command == "admin-init":
        ADMIN_TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
        try:
            fd = os.open(ADMIN_TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            print(f"Ключ уже существует в {ADMIN_TOKEN_FILE}")
        else:
            with os.fdopen(fd, "w", encoding="ascii") as file:
                file.write(secrets.token_urlsafe(32) + "\n")
            print(f"Ключ создан в {ADMIN_TOKEN_FILE}")
    else:
        initialize()
        with closing(connect()) as db, db:
            result = db.execute(
                "INSERT INTO users(name,email,password_hash) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING",
                ("Преподаватель", "teacher@example.org", hasher.hash("Afisha-Demo-22")),
            )
            print("Аккаунт создан." if result.rowcount else "Такой email уже существует.")
