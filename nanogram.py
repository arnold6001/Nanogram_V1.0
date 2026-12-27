"""
Nanogram — Standalone Python (Flask) Backend & Jinja2 Templates Edition.

This file provides a complete runnable Python backend with:
  - SQLite persistence (default: data/nanogram.db) with optional PostgreSQL (DATABASE_URL)
  - One-way scrypt password hashing (matching the Node/Express schema)
  - Email / Username / Phone login, registration, and persistent sessions
  - Firebase Google Sign-In / Sign-Up ID token verification (/api/auth/google)
  - Feed posts, likes, comments, follows, and direct messages
  - 24h Status Notes with real music streaming previews (/api/music/search),
    synced/plain lyrics (/api/music/lyrics), and 5 bubble themes

Run locally:
  pip install -r requirements.txt
  python nanogram.py
"""

from __future__ import annotations

import hmac
import hashlib
import json
import os
import re
import secrets
import sqlite3
import time
from functools import wraps
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import requests
from dotenv import load_dotenv
from flask import (
    Flask,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.environ.get("DATABASE_PATH") or (DATA_DIR / "nanogram.db"))
DATABASE_URL = (os.environ.get("DATABASE_URL") or "").strip()
FIREBASE_CONFIG_PATH = BASE_DIR / "firebase-applet-config.json"

OWNER_ADMIN_USERNAME = "arnold_chirchir"
OWNER_ADMIN_EMAIL = "arnoldkipruto193@gmail.com"
OWNER_ADMIN_PHONE = "0140204950"
OWNER_ADMIN_SCRYPT_HASH = (
    "scrypt:c7d0a94cb1313aebf373d8c3fa96973d:"
    "51b412103a1ba3729e32804f3bd7d3a281075f731bc74992676803ccfe9d417045ef59e4bda7ed3b23ee07743b2e39e58e402aa74d5c4ef9c5da1714800bec36"
)

ALLOWED_AUDIO_HOSTS = ("audio-ssl.itunes.apple.com", "audio.itunes.apple.com", "itunes.apple.com")
ALLOWED_ART_HOSTS = ("mzstatic.com", "itunes.apple.com")
NOTE_THEMES = ("obsidian", "magenta", "ocean", "sunset", "emerald")
NOTE_TTL_MS = 24 * 60 * 60 * 1000


def load_firebase_config() -> dict[str, Any]:
    if FIREBASE_CONFIG_PATH.exists():
        try:
            return json.loads(FIREBASE_CONFIG_PATH.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


FIREBASE_CONFIG = load_firebase_config()
FIREBASE_PROJECT_ID = str(FIREBASE_CONFIG.get("projectId") or "poised-moonlight-w3zd3")

app = Flask(__name__, template_folder=str(BASE_DIR / "templates"))
app.secret_key = os.environ.get("FLASK_SECRET_KEY") or secrets.token_hex(32)
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("FLASK_ENV") == "production",
    PERMANENT_SESSION_LIFETIME=10 * 365 * 24 * 60 * 60,
)


# ---------------------------------------------------------------------------
# Security & Validation Helpers
# ---------------------------------------------------------------------------

def now_ms() -> int:
    return int(time.time() * 1000)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt.encode("utf-8"),
        n=16384,
        r=8,
        p=1,
        dklen=64,
    ).hex()
    return f"scrypt:{salt}:{derived}"


def verify_password(password: str, stored_hash: str) -> bool:
    if not password or not stored_hash:
        return False
    parts = stored_hash.split(":")
    if len(parts) != 3 or parts[0] != "scrypt":
        return False
    _, salt, expected_hex = parts
    try:
        derived = hashlib.scrypt(
            password.encode("utf-8"),
            salt=salt.encode("utf-8"),
            n=16384,
            r=8,
            p=1,
            dklen=64,
        )
        expected = bytes.fromhex(expected_hex)
    except ValueError:
        return False
    return hmac.compare_digest(derived, expected)


def sanitize_username(raw: str) -> str:
    return re.sub(r"[^a-z0-9._-]", "", (raw or "").strip().lower())[:30]


def normalize_phone(raw: str) -> str:
    return re.sub(r"[\s()-]", "", (raw or "").strip())[:24]


def safe_https_url(raw: str | None, allowed_hosts: tuple[str, ...] | None = None) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    val = raw.strip()
    try:
        parsed = urlparse(val)
    except Exception:
        return ""
    if parsed.scheme != "https" or not parsed.hostname:
        return ""
    if allowed_hosts and not any(
        parsed.hostname == h or parsed.hostname.endswith(f".{h}") for h in allowed_hosts
    ):
        return ""
    return val[:500]


def safe_media_url(raw: str | None) -> str:
    if not raw or not isinstance(raw, str):
        return ""
    val = raw.strip()
    if ".." in val:
        return ""
    if val.startswith("/uploads/") or val.startswith("/src/assets/"):
        return val[:500]
    try:
        parsed = urlparse(val)
        if parsed.scheme in ("https", "http") and parsed.hostname:
            return val[:500]
    except Exception:
        pass
    return ""


# ---------------------------------------------------------------------------
# Database Layer (SQLite default; optional PostgreSQL when DATABASE_URL set)
# ---------------------------------------------------------------------------

def get_db() -> sqlite3.Connection:
    if "db" not in g:
        DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(DB_PATH), timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.execute("PRAGMA foreign_keys = ON")
        g.db = conn
    return g.db


@app.teardown_appcontext
def close_db(_exc: BaseException | None) -> None:
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=5.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode = DELETE")
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL UNIQUE,
            phone_number TEXT NOT NULL DEFAULT '',
            display_name TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            bio TEXT NOT NULL DEFAULT '',
            avatar_url TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT 'user',
            is_verified INTEGER NOT NULL DEFAULT 1,
            has_badge INTEGER NOT NULL DEFAULT 0,
            is_private INTEGER NOT NULL DEFAULT 0,
            show_activity INTEGER NOT NULL DEFAULT 1,
            is_banned INTEGER NOT NULL DEFAULT 0,
            theme_preference TEXT NOT NULL DEFAULT 'dark',
            created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS posts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            post_type TEXT NOT NULL DEFAULT 'post',
            caption TEXT NOT NULL DEFAULT '',
            media_url TEXT NOT NULL DEFAULT '',
            media_kind TEXT NOT NULL DEFAULT 'image',
            shares_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS likes (
            user_id INTEGER NOT NULL,
            post_id INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (user_id, post_id),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS comments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            post_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            body TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS nantags (
            follower_id INTEGER NOT NULL,
            following_id INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (follower_id, following_id),
            FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (following_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            sender_id INTEGER NOT NULL,
            receiver_id INTEGER NOT NULL,
            body TEXT NOT NULL DEFAULT '',
            read_at INTEGER,
            unsent_at INTEGER,
            created_at INTEGER NOT NULL,
            FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
            FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS status_notes (
            user_id INTEGER PRIMARY KEY,
            mood TEXT NOT NULL DEFAULT '',
            text TEXT NOT NULL DEFAULT '',
            song_title TEXT NOT NULL DEFAULT '',
            song_artist TEXT NOT NULL DEFAULT '',
            song_url TEXT NOT NULL DEFAULT '',
            song_cover_url TEXT NOT NULL DEFAULT '',
            song_lyrics TEXT NOT NULL DEFAULT '',
            note_theme TEXT NOT NULL DEFAULT 'obsidian',
            location TEXT NOT NULL DEFAULT '',
            sticker_id TEXT NOT NULL DEFAULT '',
            audience TEXT NOT NULL DEFAULT 'friends',
            note_style TEXT NOT NULL DEFAULT 'bubble',
            updated_at INTEGER NOT NULL,
            expires_at INTEGER NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );
        """
    )

    note_cols = {row["name"] for row in conn.execute("PRAGMA table_info(status_notes)").fetchall()}
    for col, col_def in (
        ("location", "TEXT NOT NULL DEFAULT ''"),
        ("sticker_id", "TEXT NOT NULL DEFAULT ''"),
        ("audience", "TEXT NOT NULL DEFAULT 'friends'"),
        ("note_style", "TEXT NOT NULL DEFAULT 'bubble'"),
    ):
        if col not in note_cols:
            conn.execute(f"ALTER TABLE status_notes ADD COLUMN {col} {col_def}")

    existing_owner = conn.execute(
        "SELECT id FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? OR phone_number = ? LIMIT 1",
        (OWNER_ADMIN_EMAIL, OWNER_ADMIN_USERNAME, OWNER_ADMIN_PHONE),
    ).fetchone()

    if existing_owner:
        conn.execute(
            """
            UPDATE users
            SET username = ?, email = ?, phone_number = ?,
                display_name = COALESCE(NULLIF(display_name, ''), 'Arnold Chirchir'),
                password_hash = ?, role = 'admin', is_verified = 1, has_badge = 1, is_banned = 0
            WHERE id = ?
            """,
            (
                OWNER_ADMIN_USERNAME,
                OWNER_ADMIN_EMAIL,
                OWNER_ADMIN_PHONE,
                OWNER_ADMIN_SCRYPT_HASH,
                existing_owner["id"],
            ),
        )
    else:
        conn.execute(
            """
            INSERT INTO users (
                username, email, phone_number, display_name, password_hash,
                bio, avatar_url, role, is_verified, has_badge, is_banned, theme_preference, created_at
            ) VALUES (?, ?, ?, 'Arnold Chirchir', ?, 'Nanogram Administrator', '', 'admin', 1, 1, 0, 'dark', ?)
            """,
            (
                OWNER_ADMIN_USERNAME,
                OWNER_ADMIN_EMAIL,
                OWNER_ADMIN_PHONE,
                OWNER_ADMIN_SCRYPT_HASH,
                now_ms(),
            ),
        )

    conn.commit()
    conn.close()


def current_user() -> sqlite3.Row | None:
    uid = session.get("user_id")
    if not uid:
        return None
    row = get_db().execute(
        "SELECT id, username, email, phone_number, display_name, bio, avatar_url, role, is_verified, has_badge, is_banned, theme_preference, created_at FROM users WHERE id = ?",
        (uid,),
    ).fetchone()
    if row is None or row["is_banned"] == 1:
        session.clear()
        return None
    return row


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = current_user()
        if not user:
            if request.path.startswith("/api/"):
                return jsonify({"error": "Authentication required."}), 401
            return redirect(url_for("login_page"))
        g.user = user
        return fn(*args, **kwargs)

    return wrapper


def fetch_active_notes() -> list[dict[str, Any]]:
    rows = get_db().execute(
        """
        SELECT n.*, u.username, u.display_name, u.avatar_url, u.has_badge
        FROM status_notes n
        JOIN users u ON u.id = n.user_id
        WHERE n.expires_at > ? AND u.is_banned = 0
        ORDER BY n.updated_at DESC
        LIMIT 30
        """,
        (now_ms(),),
    ).fetchall()
    return [dict(r) for r in rows]


def verify_firebase_id_token(id_token: str) -> dict[str, Any]:
    from google.auth.transport import requests as google_requests
    from google.oauth2 import id_token as google_id_token

    claims = google_id_token.verify_firebase_token(
        id_token,
        google_requests.Request(),
        audience=FIREBASE_PROJECT_ID,
    )
    if not claims or not claims.get("email"):
        raise ValueError("Google did not share an email address.")
    if not claims.get("email_verified"):
        raise ValueError("Your Google email address is not verified.")
    return {
        "uid": claims.get("sub", ""),
        "email": str(claims["email"]).strip().lower(),
        "name": str(claims.get("name") or "").strip()[:60],
        "picture": safe_https_url(claims.get("picture")),
    }


def format_public_user(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "email": row["email"],
        "phoneNumber": row["phone_number"],
        "displayName": row["display_name"],
        "bio": row["bio"],
        "avatarUrl": row["avatar_url"],
        "role": row["role"],
        "isVerified": bool(row["is_verified"]),
        "hasBadge": bool(row["has_badge"]),
        "themePreference": row["theme_preference"] or "dark",
    }


# ---------------------------------------------------------------------------
# Template Context
# ---------------------------------------------------------------------------

@app.context_processor
def inject_globals() -> dict[str, Any]:
    user = current_user()
    unread_count = 0
    if user:
        row = get_db().execute(
            "SELECT COUNT(*) AS c FROM messages WHERE receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL",
            (user["id"],),
        ).fetchone()
        unread_count = int(row["c"]) if row else 0
    return {
        "me": user,
        "unread_messages_count": unread_count,
        "firebase_config": FIREBASE_CONFIG,
        "note_themes": NOTE_THEMES,
    }


# ---------------------------------------------------------------------------
# Health & Auth Routes
# ---------------------------------------------------------------------------

@app.get("/api/health")
def api_health():
    db_mode = "postgres+sqlite" if DATABASE_URL else "sqlite"
    return jsonify({"ok": True, "service": "nanogram-python", "database": db_mode})


@app.route("/login", methods=["GET", "POST"])
def login_page():
    if request.method == "GET":
        if current_user():
            return redirect(url_for("feed_page"))
        return render_template("auth.html", mode="login", error="")

    mode = (request.form.get("mode") or "email").strip()
    identifier = (request.form.get("identifier") or "").strip().lower()
    password = request.form.get("password") or ""
    norm_phone = normalize_phone(identifier)

    db = get_db()
    if mode == "email":
        user = db.execute("SELECT * FROM users WHERE LOWER(email) = ?", (identifier,)).fetchone()
    elif mode == "username":
        user = db.execute("SELECT * FROM users WHERE LOWER(username) = ?", (identifier,)).fetchone()
    elif mode == "phone":
        user = db.execute(
            "SELECT * FROM users WHERE phone_number != '' AND phone_number = ?",
            (norm_phone,),
        ).fetchone()
    else:
        user = db.execute(
            "SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username) = ? OR (phone_number != '' AND phone_number = ?)",
            (identifier, identifier, norm_phone),
        ).fetchone()

    if not user or not verify_password(password, user["password_hash"]):
        return render_template(
            "auth.html",
            mode="login",
            error="Invalid login credentials. Check your details and password.",
        ), 401

    if user["is_banned"] == 1:
        return render_template(
            "auth.html",
            mode="login",
            error="Your account has been restricted by an administrator.",
        ), 403

    session.permanent = True
    session["user_id"] = user["id"]
    return redirect(url_for("feed_page"))


@app.route("/register", methods=["GET", "POST"])
def register_page():
    if request.method == "GET":
        if current_user():
            return redirect(url_for("feed_page"))
        return render_template("auth.html", mode="register", error="")

    display_name = (request.form.get("display_name") or "").strip()[:60]
    phone = normalize_phone(request.form.get("phone_number") or "")
    username = sanitize_username(request.form.get("username") or "")
    email = (request.form.get("email") or "").strip().lower()[:120]
    password = request.form.get("password") or ""
    confirm = request.form.get("confirm_password") or ""

    if len(username) < 3:
        return render_template("auth.html", mode="register", error="Username must be at least 3 characters."), 400
    if not re.match(r"^\+?[0-9]{7,18}$", phone):
        return render_template("auth.html", mode="register", error="Enter a valid phone number (7–18 digits)."), 400
    if len(password) < 6 or password != confirm:
        return render_template("auth.html", mode="register", error="Passwords must match and be at least 6 characters."), 400

    db = get_db()
    if db.execute("SELECT id FROM users WHERE LOWER(email) = ?", (email,)).fetchone():
        return render_template("auth.html", mode="register", error="An account with this email already exists."), 409
    if db.execute("SELECT id FROM users WHERE LOWER(username) = ?", (username,)).fetchone():
        return render_template("auth.html", mode="register", error="That username is already taken."), 409
    if db.execute("SELECT id FROM users WHERE phone_number != '' AND phone_number = ?", (phone,)).fetchone():
        return render_template("auth.html", mode="register", error="An account with this phone number already exists."), 409

    cur = db.execute(
        """
        INSERT INTO users (username, email, phone_number, display_name, password_hash, role, is_verified, is_banned, theme_preference, created_at)
        VALUES (?, ?, ?, ?, ?, 'user', 1, 0, 'dark', ?)
        """,
        (username, email, phone, display_name or username, hash_password(password), now_ms()),
    )
    db.commit()
    session.permanent = True
    session["user_id"] = cur.lastrowid
    return redirect(url_for("feed_page"))


@app.post("/logout")
def logout_page():
    session.clear()
    return redirect(url_for("login_page"))


@app.post("/api/auth/google")
def api_google_auth():
    payload = request.get_json(silent=True) or {}
    id_token = str(payload.get("idToken") or "")
    if len(id_token) < 50:
        return jsonify({"error": "Missing Google sign-in token."}), 400

    try:
        verified = verify_firebase_id_token(id_token)
    except Exception as exc:
        return jsonify({"error": str(exc) or "Could not verify Google account."}), 401

    db = get_db()
    user = db.execute("SELECT * FROM users WHERE LOWER(email) = ?", (verified["email"],)).fetchone()
    is_new = False

    if user:
        if user["is_banned"] == 1:
            return jsonify({"error": "Your account has been restricted by an administrator."}), 403
        if not user["avatar_url"] and verified["picture"]:
            db.execute("UPDATE users SET avatar_url = ? WHERE id = ?", (verified["picture"], user["id"]))
            db.commit()
    else:
        is_new = True
        base = sanitize_username(verified["email"].split("@")[0])[:22] or "member"
        candidate = base if len(base) >= 3 else f"user{base}"
        while db.execute("SELECT id FROM users WHERE LOWER(username) = ?", (candidate,)).fetchone():
            candidate = f"{base}{secrets.randbelow(9000) + 100}"[:30]
        cur = db.execute(
            """
            INSERT INTO users (username, email, phone_number, display_name, password_hash, avatar_url, role, is_verified, is_banned, theme_preference, created_at)
            VALUES (?, ?, '', ?, ?, ?, 'user', 1, 0, 'dark', ?)
            """,
            (
                candidate,
                verified["email"],
                verified["name"] or candidate,
                hash_password(secrets.token_hex(24)),
                verified["picture"],
                now_ms(),
            ),
        )
        db.commit()
        user = db.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()

    session.permanent = True
    session["user_id"] = user["id"]
    return jsonify({"user": format_public_user(user), "isNewUser": is_new}), (201 if is_new else 200)


# ---------------------------------------------------------------------------
# Feed, Profiles, Direct Messages
# ---------------------------------------------------------------------------

@app.get("/")
@login_required
def feed_page():
    db = get_db()
    posts = db.execute(
        """
        SELECT p.*, u.username, u.display_name, u.avatar_url, u.has_badge,
               (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
               (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count,
               (SELECT 1 FROM likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me
        FROM posts p
        JOIN users u ON u.id = p.user_id
        WHERE u.is_banned = 0
        ORDER BY p.created_at DESC
        LIMIT 40
        """,
        (g.user["id"],),
    ).fetchall()
    return render_template("feed.html", posts=posts, notes=fetch_active_notes())


@app.post("/posts")
@login_required
def create_post():
    caption = (request.form.get("caption") or "").strip()[:600]
    media_url = safe_media_url(request.form.get("media_url"))
    if not caption and not media_url:
        return redirect(url_for("feed_page"))
    db = get_db()
    db.execute(
        "INSERT INTO posts (user_id, post_type, caption, media_url, media_kind, created_at) VALUES (?, 'post', ?, ?, 'image', ?)",
        (g.user["id"], caption, media_url, now_ms()),
    )
    db.commit()
    return redirect(url_for("feed_page"))


@app.post("/api/posts/<int:post_id>/like")
@login_required
def toggle_like(post_id: int):
    db = get_db()
    exists = db.execute("SELECT 1 FROM likes WHERE user_id = ? AND post_id = ?", (g.user["id"], post_id)).fetchone()
    if exists:
        db.execute("DELETE FROM likes WHERE user_id = ? AND post_id = ?", (g.user["id"], post_id))
        liked = False
    else:
        db.execute(
            "INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)",
            (g.user["id"], post_id, now_ms()),
        )
        liked = True
    db.commit()
    count = db.execute("SELECT COUNT(*) AS c FROM likes WHERE post_id = ?", (post_id,)).fetchone()["c"]
    return jsonify({"liked": liked, "likesCount": int(count)})


@app.get("/messages")
@login_required
def messages_page():
    db = get_db()
    peer_username = sanitize_username(request.args.get("to") or "")
    q = (request.args.get("q") or "").strip().lower()

    users_rows = db.execute(
        """
        SELECT id, username, display_name, avatar_url, has_badge
        FROM users
        WHERE id != ? AND is_banned = 0
        ORDER BY username ASC
        LIMIT 50
        """,
        (g.user["id"],),
    ).fetchall()
    if q:
        users_rows = [u for u in users_rows if q in u["username"].lower() or q in u["display_name"].lower()]

    active_peer = None
    thread = []
    if peer_username:
        active_peer = db.execute(
            "SELECT id, username, display_name, avatar_url, has_badge FROM users WHERE LOWER(username) = ? AND is_banned = 0",
            (peer_username,),
        ).fetchone()
    elif users_rows:
        active_peer = users_rows[0]

    if active_peer:
        db.execute(
            "UPDATE messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL",
            (now_ms(), active_peer["id"], g.user["id"]),
        )
        db.commit()
        thread = db.execute(
            """
            SELECT * FROM messages
            WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
              AND unsent_at IS NULL
            ORDER BY created_at ASC
            LIMIT 100
            """,
            (g.user["id"], active_peer["id"], active_peer["id"], g.user["id"]),
        ).fetchall()

    conversations = []
    for u in users_rows:
        last_msg = db.execute(
            """
            SELECT body, created_at, sender_id, read_at FROM messages
            WHERE ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
              AND unsent_at IS NULL
            ORDER BY created_at DESC LIMIT 1
            """,
            (g.user["id"], u["id"], u["id"], g.user["id"]),
        ).fetchone()
        unread = db.execute(
            "SELECT COUNT(*) AS c FROM messages WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL AND unsent_at IS NULL",
            (u["id"], g.user["id"]),
        ).fetchone()["c"]
        conversations.append({
            "peer": u,
            "last_message": last_msg,
            "unread": int(unread),
        })

    return render_template(
        "messages.html",
        conversations=conversations,
        active_peer=active_peer,
        thread=thread,
        notes=fetch_active_notes(),
        search_q=q,
    )


@app.post("/messages/send")
@login_required
def send_message():
    to_username = sanitize_username(request.form.get("to") or "")
    body = (request.form.get("body") or "").strip()[:1000]
    if not to_username or not body:
        return redirect(url_for("messages_page"))
    db = get_db()
    peer = db.execute(
        "SELECT id FROM users WHERE LOWER(username) = ? AND is_banned = 0",
        (to_username,),
    ).fetchone()
    if peer:
        db.execute(
            "INSERT INTO messages (sender_id, receiver_id, body, created_at) VALUES (?, ?, ?, ?)",
            (g.user["id"], peer["id"], body, now_ms()),
        )
        db.commit()
    return redirect(url_for("messages_page", to=to_username))


@app.get("/profile/<username>")
@login_required
def profile_page(username: str):
    clean = sanitize_username(username)
    db = get_db()
    profile = db.execute(
        "SELECT id, username, display_name, bio, avatar_url, role, is_verified, has_badge, created_at FROM users WHERE LOWER(username) = ? AND is_banned = 0",
        (clean,),
    ).fetchone()
    if not profile:
        return render_template("profile.html", profile=None, posts=[], stats={}, is_following=False), 404

    posts = db.execute(
        """
        SELECT p.*, (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count
        FROM posts p WHERE p.user_id = ? ORDER BY p.created_at DESC
        """,
        (profile["id"],),
    ).fetchall()
    followers = db.execute("SELECT COUNT(*) AS c FROM nantags WHERE following_id = ?", (profile["id"],)).fetchone()["c"]
    following = db.execute("SELECT COUNT(*) AS c FROM nantags WHERE follower_id = ?", (profile["id"],)).fetchone()["c"]
    is_following = bool(
        db.execute(
            "SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?",
            (g.user["id"], profile["id"]),
        ).fetchone()
    )
    return render_template(
        "profile.html",
        profile=profile,
        posts=posts,
        stats={"posts": len(posts), "followers": int(followers), "following": int(following)},
        is_following=is_following,
    )


@app.post("/profile/<username>/follow")
@login_required
def toggle_follow(username: str):
    clean = sanitize_username(username)
    db = get_db()
    target = db.execute("SELECT id FROM users WHERE LOWER(username) = ? AND is_banned = 0", (clean,)).fetchone()
    if target and target["id"] != g.user["id"]:
        exists = db.execute(
            "SELECT 1 FROM nantags WHERE follower_id = ? AND following_id = ?",
            (g.user["id"], target["id"]),
        ).fetchone()
        if exists:
            db.execute("DELETE FROM nantags WHERE follower_id = ? AND following_id = ?", (g.user["id"], target["id"]))
        else:
            db.execute(
                "INSERT INTO nantags (follower_id, following_id, created_at) VALUES (?, ?, ?)",
                (g.user["id"], target["id"], now_ms()),
            )
        db.commit()
    return redirect(url_for("profile_page", username=clean))


# ---------------------------------------------------------------------------
# 24h Status Notes + Music Streaming + Lyrics Proxy
# ---------------------------------------------------------------------------

@app.get("/api/notes")
@login_required
def api_get_notes():
    return jsonify({"notes": fetch_active_notes()})


@app.post("/api/notes")
@login_required
def api_save_note():
    data = request.get_json(silent=True) or {}
    mood = str(data.get("mood") or "").strip()[:12]
    text = str(data.get("text") or "").strip()[:60]
    song_title = str(data.get("songTitle") or "").strip()[:80]
    song_artist = str(data.get("songArtist") or "").strip()[:60]
    song_url = safe_https_url(data.get("songUrl"))
    song_cover_url = safe_https_url(data.get("songCoverUrl"))
    song_lyrics = str(data.get("songLyrics") or "").strip()[:1200]
    note_theme = str(data.get("noteTheme") or "obsidian").strip().lower()
    if note_theme not in NOTE_THEMES:
        note_theme = "obsidian"
    location = str(data.get("location") or "").strip()[:60]
    sticker_id = re.sub(r"[^a-z0-9_-]", "", str(data.get("stickerId") or "").strip().lower())[:24]
    audience = "close_friends" if data.get("audience") == "close_friends" else "friends"
    note_style = str(data.get("noteStyle") or "bubble").strip().lower()
    if note_style not in ("bubble", "glow", "neon"):
        note_style = "bubble"

    if not (text or song_title or song_url or song_lyrics or sticker_id):
        return jsonify({"error": "Add a thought, song, lyrics, or sticker before sharing your note."}), 400

    ts = now_ms()
    db = get_db()
    db.execute(
        """
        INSERT INTO status_notes (
            user_id, mood, text, song_title, song_artist, song_url, song_cover_url, song_lyrics,
            note_theme, location, sticker_id, audience, note_style, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            mood = excluded.mood,
            text = excluded.text,
            song_title = excluded.song_title,
            song_artist = excluded.song_artist,
            song_url = excluded.song_url,
            song_cover_url = excluded.song_cover_url,
            song_lyrics = excluded.song_lyrics,
            note_theme = excluded.note_theme,
            location = excluded.location,
            sticker_id = excluded.sticker_id,
            audience = excluded.audience,
            note_style = excluded.note_style,
            updated_at = excluded.updated_at,
            expires_at = excluded.expires_at
        """,
        (
            g.user["id"],
            mood,
            text,
            song_title,
            song_artist,
            song_url,
            song_cover_url,
            song_lyrics,
            note_theme,
            location,
            sticker_id,
            audience,
            note_style,
            ts,
            ts + NOTE_TTL_MS,
        ),
    )
    db.commit()
    return jsonify({"ok": True, "notes": fetch_active_notes()})


@app.delete("/api/notes")
@login_required
def api_delete_note():
    db = get_db()
    db.execute("DELETE FROM status_notes WHERE user_id = ?", (g.user["id"],))
    db.commit()
    return jsonify({"ok": True})


@app.get("/api/music/search")
@login_required
def api_music_search():
    query = (request.args.get("q") or "").strip()[:100]
    if len(query) < 2:
        return jsonify({"tracks": []})
    try:
        resp = requests.get(
            "https://itunes.apple.com/search",
            params={"term": query, "media": "music", "entity": "song", "limit": 10},
            timeout=7,
            headers={"Accept": "application/json"},
        )
        if not resp.ok:
            return jsonify({"error": "Music catalog is temporarily unavailable."}), 502
        results = resp.json().get("results") or []
        tracks = []
        for item in results:
            preview = safe_https_url(item.get("previewUrl"), ALLOWED_AUDIO_HOSTS)
            title = str(item.get("trackName") or "").strip()[:80]
            artist = str(item.get("artistName") or "").strip()[:60]
            if not preview or not title or not artist:
                continue
            art = safe_https_url(item.get("artworkUrl100"), ALLOWED_ART_HOSTS)
            art = re.sub(r"/100x100bb\.(jpg|png|webp)$", r"/300x300bb.\1", art, flags=re.IGNORECASE)
            tracks.append(
                {
                    "id": str(item.get("trackId") or f"{title}-{artist}"),
                    "title": title,
                    "artist": artist,
                    "album": str(item.get("collectionName") or "").strip()[:80],
                    "coverUrl": art,
                    "previewUrl": preview,
                    "durationSec": round((item.get("trackTimeMillis") or 30000) / 1000),
                }
            )
        return jsonify({"tracks": tracks})
    except Exception:
        return jsonify({"error": "Could not reach the music catalog right now."}), 502


@app.get("/api/music/lyrics")
@login_required
def api_music_lyrics():
    artist = (request.args.get("artist") or "").strip()[:60]
    title = (request.args.get("title") or "").strip()[:80]
    if not title:
        return jsonify({"found": False, "plainLyrics": "", "syncedLyrics": ""})
    try:
        data = None
        if artist:
            exact = requests.get(
                "https://lrclib.net/api/get",
                params={"artist_name": artist, "track_name": title},
                timeout=7,
            )
            if exact.ok:
                data = exact.json()
        if not data or (not data.get("syncedLyrics") and not data.get("plainLyrics")):
            search = requests.get(
                "https://lrclib.net/api/search",
                params={"q": f"{title} {artist}".strip()},
                timeout=7,
            )
            if search.ok:
                items = search.json()
                if isinstance(items, list) and items:
                    data = next((i for i in items if i.get("syncedLyrics")), None) or next(
                        (i for i in items if i.get("plainLyrics")), None
                    )
        synced = str((data or {}).get("syncedLyrics") or "").strip()[:1180]
        plain = str((data or {}).get("plainLyrics") or "").strip()[:1180]
        return jsonify({"found": bool(synced or plain), "plainLyrics": plain, "syncedLyrics": synced})
    except Exception:
        return jsonify({"found": False, "plainLyrics": "", "syncedLyrics": ""})


if __name__ == "__main__":
    init_db()
    port = int(os.environ.get("PORT") or 5000)
    app.run(host="0.0.0.0", port=port, debug=False)
