import base64
import binascii
import struct
import zlib
import hashlib
import json
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote, urlsplit

from flask import Flask, abort, jsonify, request
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from pymongo import MongoClient
from pymongo.errors import DuplicateKeyError, PyMongoError
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.exceptions import HTTPException

app = Flask(__name__, static_folder="public", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 1024 * 1024
ROOT = Path(__file__).resolve().parent
CATALOG = json.loads((ROOT / "public/catalog.json").read_text(encoding="utf-8-sig"))
IDS = {}
for problem in CATALOG:
    canonical = quote(problem["id"], safe="~()*!.'-")
    for alias in [problem["id"], *problem.get("previousIds", [])]:
        IDS[quote(alias, safe="~()*!.'-")] = canonical
        IDS[alias] = canonical

COOKIE = "dsa_session"
NONCE = "dsa_google_nonce"
SESSION_AGE = 60 * 60 * 24 * 7
REVISION = {"", "visited", "revisit", "revised"}


@lru_cache(maxsize=1)
def database():
    uri = os.environ.get("MONGODB_URI")
    if not uri:
        abort(503, "Account storage is not configured.")
    db = MongoClient(uri, serverSelectionTimeoutMS=6000, maxPoolSize=8)[os.getenv("MONGODB_DB", "dsa_sheet_2")]
    db.users.create_index("google", unique=True, sparse=True)
    db.users.create_index("deskLogin", unique=True, sparse=True)
    db.sessions.create_index("expires", expireAfterSeconds=0)
    db.limits.create_index("expires", expireAfterSeconds=0)
    return db


def utc():
    return datetime.now(timezone.utc)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def cookie(response, name, value, age):
    local = not os.getenv("VERCEL") and request.host.split(":")[0] in ("localhost", "127.0.0.1")
    response.set_cookie(name, value, max_age=age, httponly=True, secure=not local,
                        samesite="Lax", path="/")


def limit(action, key, maximum):
    bucket = int(time.time()) // 900
    ident = digest(f"{action}:{bucket}:{key}")
    try:
        result = database().limits.find_one_and_update(
            {"_id": ident}, {"$inc": {"count": 1}, "$setOnInsert": {"expires": utc() + timedelta(minutes=31)}},
            upsert=True, return_document=True)
    except DuplicateKeyError:
        abort(429, "Try again later.")
    if result["count"] > maximum:
        abort(429, "Too many attempts. Try again in 15 minutes.")


def logged_in():
    token = request.cookies.get(COOKIE, "")
    if len(token) != 43:
        return None
    session = database().sessions.find_one({"_id": digest(token), "provider": {"$in": ["google", "desk-password"]}, "expires": {"$gt": utc()}})
    return database().users.find_one({"_id": session["user"]}) if session else None


def empty_progress():
    return {"done": [], "saved": [], "revision": {}, "notes": {}}


def public_user(user):
    profile = {"id": str(user["_id"]), "name": user.get("displayName", "")}
    if "email" in user:
        profile["email"] = user["email"]
    if user.get("photo"):
        profile["photo"] = user["photo"]
    return profile


def profile_png(encoded):
    # The browser crops to 96 x 96 RGBA pixels. Build a PNG using only those pixels.
    size = 96
    stride = size * 4
    if not isinstance(encoded, str) or len(encoded) != size * stride * 4 // 3:
        abort(400, "Invalid profile picture.")
    try:
        pixels = base64.b64decode(encoded, validate=True)
    except (ValueError, binascii.Error):
        abort(400, "Invalid profile picture.")
    if len(pixels) != size * stride:
        abort(400, "Invalid profile picture.")

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = b"".join(b"\x00" + pixels[i:i + stride] for i in range(0, len(pixels), stride))
    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


def account_progress(user):
    progress = user.get("progress", empty_progress())
    for field in ("done", "saved"):
        progress[field] = list(dict.fromkeys(IDS.get(key, key) for key in progress[field]))
    for field in ("minutes", "loggedAt", "completedAt", "revision"):
        values = progress.get(field, {})
        for key in list(values):
            canonical = IDS.get(key, key)
            if canonical != key:
                values.setdefault(canonical, values.pop(key))
    return progress


def user_payload(user):
    return {"user": public_user(user), "progress": account_progress(user)}


def sign_in(user, provider="google"):
    token = secrets.token_urlsafe(32)
    database().sessions.insert_one({"_id": digest(token), "user": user["_id"], "provider": provider,
                                    "expires": utc() + timedelta(seconds=SESSION_AGE)})
    old = request.cookies.get(COOKIE)
    if old:
        database().sessions.delete_one({"_id": digest(old)})
    response = jsonify(user_payload(user))
    cookie(response, COOKIE, token, SESSION_AGE)
    cookie(response, NONCE, "", 0)
    return response


def normalize_id(value):
    if not isinstance(value, str) or value not in IDS:
        abort(400, "Unknown sheet question.")
    return IDS[value]


def valid_note(name, value):
    if (not isinstance(name, str) or not 1 <= len(name) <= 120 or
            any(c in name for c in ".$\x00") or name in {"__proto__", "constructor", "prototype"} or
            not isinstance(value, str) or len(value) > 4000):
        abort(400, "Invalid roadmap note (maximum 4,000 characters).")


def apply_change(progress, field, ident, value, merge=False):
    if field == "notes":
        valid_note(ident, value)
    else:
        ident = normalize_id(ident)
    if field in ("done", "saved"):
        if type(value) is not bool:
            abort(400, "Invalid progress value.")
        current = progress[field]
        if value and ident not in current:
            current.append(ident)
            if field == "done" and not merge:
                progress.setdefault("completedAt", {})[ident] = utc().isoformat()
        elif not value and ident in current:
            current.remove(ident)
            if field == "done":
                progress.get("completedAt", {}).pop(ident, None)
    elif field == "minutes":
        if type(value) is not int or not 1 <= value <= 1440:
            abort(400, "Enter 1 to 1440 minutes.")
        progress.setdefault("minutes", {})[ident] = value
        progress.setdefault("loggedAt", {})[ident] = utc().isoformat()
    elif field in ("revision", "notes"):
        if field == "revision" and (not isinstance(value, str) or value not in REVISION):
            abort(400, "Invalid revisit choice.")
        values = progress[field]
        if merge and ident in values:
            return
        if value:
            values[ident] = value
        else:
            values.pop(ident, None)
        if field == "notes" and len(values) > 100:
            abort(400, "Too many roadmap notes.")
    else:
        abort(400, "Unknown progress field.")


def merge_backup(progress, backup):
    if not isinstance(backup, dict) or not {"done", "saved"} <= backup.keys():
        abort(400, "Choose a DSA Desk progress backup.")
    skipped = set()
    for field in ("done", "saved", "notes", "revision"):
        values = backup.get(field, [] if field in ("done", "saved") else {})
        if field in ("done", "saved"):
            if not isinstance(values, list) or len(values) > 5000:
                abort(400, "Invalid question list.")
            for ident in values:
                if isinstance(ident, str) and ident not in IDS:
                    skipped.add(ident)
                    continue
                apply_change(progress, field, ident, True, merge=True)
        else:
            if not isinstance(values, dict):
                abort(400, "Invalid backup fields.")
            for ident, value in values.items():
                if field == "revision" and ident not in IDS:
                    skipped.add(ident)
                    continue
                apply_change(progress, field, ident, value, merge=True)
    return len(skipped)


def save(user, body, importing):
    for _ in range(6):
        progress = account_progress(user)
        skipped = 0
        if importing:
            skipped = merge_backup(progress, body.get("backup"))
        else:
            apply_change(progress, body.get("field"), body.get("id"), body.get("value"))
        changed = database().users.update_one({"_id": user["_id"], "version": user["version"]},
                         {"$set": {"progress": progress}, "$inc": {"version": 1}})
        if changed.matched_count:
            return jsonify(progress=progress, skipped=skipped)
        user = database().users.find_one({"_id": user["_id"]})
    abort(409, "Concurrent update. Please retry.")


@app.after_request
def private(response):
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.errorhandler(HTTPException)
def http_error(error):
    return jsonify(error=error.description), error.code


@app.errorhandler(PyMongoError)
def db_error(error):
    app.logger.error("MongoDB request failed: %s code=%s",
                     type(error).__name__, getattr(error, "code", None))
    return jsonify(error="Account storage is temporarily unavailable."), 503


@app.get("/")
def home():
    return app.send_static_file("index.html")


@app.route("/api/index", methods=["GET", "POST"])
def account():
    if request.method == "GET":
        user = logged_in()
        nonce = request.cookies.get(NONCE) or secrets.token_urlsafe(24)
        response = jsonify(**(user_payload(user) if user else {"user": None}),
                           googleClientId=os.getenv("GOOGLE_CLIENT_ID", ""), nonce=nonce)
        cookie(response, NONCE, nonce, 900)
        return response
    origin = request.headers.get("Origin")
    if request.headers.get("X-DSA-Request") != "1" or (origin and urlsplit(origin).netloc != request.host):
        abort(403, "Invalid request origin.")
    if not request.is_json:
        abort(415, "JSON required.")
    body = request.get_json()
    if not isinstance(body, dict):
        abort(400, "Invalid request.")
    action = body.get("action")
    if action in ("google", "register", "login"):
        ip = request.remote_addr or ""
        if os.getenv("VERCEL"):
            ip = request.headers.get("x-vercel-forwarded-for", ip).split(",")[0]
        limit("auth", ip, 45)
    if action in ("register", "login"):
        login = body.get("loginId")
        password = body.get("password")
        if not isinstance(login, str) or not re.fullmatch(r"[a-z0-9_.-]{3,40}", login.strip().lower()):
            abort(400, "Use 3-40 letters, numbers, dots, dashes or underscores for your login ID.")
        login = login.strip().lower()
        if not isinstance(password, str) or not 12 <= len(password) <= 128:
            abort(400, "Use a password with 12-128 characters.")
        limit("password", login, 25)
        if action == "register":
            name = body.get("name")
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 50:
                abort(400, "Enter your name (up to 50 characters).")
            user = {"deskLogin": login, "passwordHash": generate_password_hash(password),
                    "displayName": name.strip(), "version": 0}
            try:
                database().users.insert_one(user)
            except DuplicateKeyError:
                abort(409, "Choose a different login ID.")
        else:
            user = database().users.find_one({"deskLogin": login})
            if not user or not check_password_hash(user["passwordHash"], password):
                abort(401, "Incorrect login ID or password.")
        return sign_in(user, "desk-password")
    if action == "google":
        client_id = os.getenv("GOOGLE_CLIENT_ID")
        if not client_id:
            abort(503, "Google sign-in is not configured.")
        try:
            claims = id_token.verify_oauth2_token(body.get("credential", ""), GoogleRequest(), client_id)
        except (ValueError, TypeError):
            abort(401, "Invalid Google sign-in.")
        nonce = request.cookies.get(NONCE, "")
        if not nonce or claims.get("nonce") != nonce or not claims.get("sub") or claims.get("email_verified") is not True or not isinstance(claims.get("email"), str) or not claims["email"].strip():
            abort(401, "Refresh and try Google sign-in again.")
        sub = claims["sub"]
        try:
            user = database().users.find_one_and_update({"google": sub},
                     {"$set":{"email":claims["email"]}, "$setOnInsert":{"version":0}},
                     upsert=True, return_document=True)
        except DuplicateKeyError:
            user = database().users.find_one({"google": sub})
        return sign_in(user)
    if action not in ("photo", "rename", "logout", "change", "import"):
        abort(400, "Unknown action.")
    user = logged_in()
    if not user or body.get("account") != str(user["_id"]):
        abort(401, "Account changed or session expired. Sign in again.")
    if action == "photo":
        photo = profile_png(body.get("pixels"))
        database().users.update_one({"_id": user["_id"]}, {"$set": {"photo": photo}})
        return jsonify(photo=photo)
    if action == "rename":
        name = body.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 50:
            abort(400, "Enter a name between 1 and 50 characters.")
        database().users.update_one({"_id": user["_id"]}, {"$set": {"displayName": name.strip()}})
        return jsonify(name=name.strip())
    if action == "logout":
        database().sessions.delete_one({"_id":digest(request.cookies[COOKIE])})
        response = jsonify(ok=True)
        cookie(response, COOKIE, "", 0)
        return response
    if action in ("change", "import"):
        return save(user, body, action == "import")
    abort(400, "Unknown action.")
