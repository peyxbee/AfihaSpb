import argparse
import os
from contextlib import closing

import uvicorn

from server import app, connect, hasher, initialize


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["serve", "demo"])
    args = parser.parse_args()
    if args.command == "serve":
        uvicorn.run(app, host=os.getenv("HOST", "0.0.0.0"), port=int(os.getenv("PORT", "8000")))
    else:
        initialize()
        with closing(connect()) as db, db:
            result = db.execute(
                "INSERT INTO users(name,email,password_hash) VALUES(?,?,?) ON CONFLICT(email) DO NOTHING",
                ("Преподаватель", "teacher@example.org", hasher.hash("Afisha-Demo-22")),
            )
            print("Аккаунт создан." if result.rowcount else "Такой email уже существует.")
