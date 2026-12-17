import hashlib
import hmac
import ipaddress
import json
import math
import os
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from uuid import UUID

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from pymysql.err import IntegrityError

from .wallet import SOLO_DAILY_CAP, OP_ID_MAX, Wallets, clean_stars, STARS_LIMIT, ARSENAL, clean_unlocked, LEGACY_UNLOCKED

SESSION_SECONDS = 30 * 86400
CODE_SECONDS = 600
PROGRESS_LIMIT = 64 * 1024
GUEST_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # as net/guest_name.gd
USERNAME = re.compile(r"[A-Za-z0-9_]{3,16}", re.ASCII)
TOKEN = re.compile(r"[A-Za-z0-9_-]{43}", re.ASCII)
CODE = re.compile(r"[ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789]{4}")
DUPLICATE_ERRORS = (IntegrityError, sqlite3.IntegrityError)
REPLAY_FILE = re.compile(r"[A-Za-z0-9_.-]{1,64}", re.ASCII)
REPLAY_OWNER = re.compile(r"a:[0-9]{1,19}|g:[A-Za-z0-9_-]{1,36}", re.ASCII)
REPLAY_CODE = re.compile(r"[a-z0-9]{16}", re.ASCII)
REPLAY_MAX_BYTES = 48 * 1024 * 1024
REPLAYS_ACCOUNT = 5   # newest replays an account keeps
REPLAYS_GUEST = 1     # and a guest


class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.code = code
        self.message = message


def bad_request(message="Check the request fields and try again."):
    return ApiError(400, "bad_request", message)


def invalid_session():
    return ApiError(401, "invalid_session", "Your session is invalid or expired.")


def not_linked():
    return ApiError(404, "not_linked", "No Minecraft account is linked.")


def expired():
    return ApiError(410, "code_expired", "This code has expired. Request a new code.")


def duplicate(exc):
    return (isinstance(exc, IntegrityError) and exc.args[0] == 1062
            or isinstance(exc, sqlite3.IntegrityError)
            and exc.sqlite_errorcode in (sqlite3.SQLITE_CONSTRAINT_UNIQUE, sqlite3.SQLITE_CONSTRAINT_PRIMARYKEY))


def utc(value):
    return datetime.fromtimestamp(value, timezone.utc).replace(tzinfo=None, microsecond=0)


def iso(value):
    if value is None:
        return None
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def valid_password(value):
    return isinstance(value, str) and 8 <= len(value) <= 128


def progress_json(value):
    if not isinstance(value, dict):
        raise bad_request("Progress must be an object.")
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if len(encoded.encode("utf-8")) > PROGRESS_LIMIT:
        raise ApiError(413, "too_large", "Progress exceeds 64 KB.")
    return encoded


START_ELO = 400  # a new account's rating (schema default, migrations/005); verify-session reports it for a missing row


def worn_cosmetics(data):
    """The skin and flag an account wears in a match (its saved Locker): an equipped id counts only when the
    account owns it. The game server checks the ids against its catalog (game/cosmetics.gd)."""
    try:
        blob = json.loads(data) if isinstance(data, (str, bytes)) else data
    except ValueError:
        blob = None
    co = blob.get("cosmetics") if isinstance(blob, dict) else None
    out = {"skin": "", "flag": ""}
    if not isinstance(co, dict):
        return out
    owned = co.get("owned")
    for slot in out:
        v = co.get(slot)
        if isinstance(v, str) and 0 < len(v) <= 64 and isinstance(owned, (dict, list)) and v in owned:
            out[slot] = v
    return out


def token_hash(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


def client_ip(peer, forwarded):
    if peer == "127.0.0.1" and forwarded:
        try:
            return str(ipaddress.ip_address(forwarded.rsplit(",", 1)[-1].strip()))
        except ValueError:
            pass
    return peer


class Limits:
    def __init__(self, clock):
        self.clock = clock
        self.keys = defaultdict(deque)
        self.lock = threading.Lock()
        self.next_cleanup = 0

    def take(self, key, maximum, window=600):
        now = self.clock()
        with self.lock:
            if now >= self.next_cleanup:
                for old_key, attempts in list(self.keys.items()):
                    if not attempts or attempts[-1][0] <= now - 600:
                        del self.keys[old_key]
                self.next_cleanup = now + 60
            attempts = self.keys[key]
            while attempts and attempts[0][0] <= now - window:
                attempts.popleft()
            if len(attempts) >= maximum:
                raise ApiError(429, "rate_limited", "Too many attempts. Wait and try again.")
            ticket = (now, object())
            attempts.append(ticket)
            return ticket

    def release(self, key, ticket):
        with self.lock:
            attempts = self.keys.get(key)
            if attempts and ticket in attempts:
                attempts.remove(ticket)


def elo_changes(players, ratings):
    """Average multiplayer Elo deltas using the same pre-match ratings for every pair."""
    ranks = [(p["left_early"], p["placement"]) for p in players]
    changes = []
    for i, player in enumerate(players):
        rating = ratings[player["account_id"]]
        before = rating["elo"]
        k = 32 if rating["matches"] < 10 else 24
        pair_deltas = []
        for j, opponent in enumerate(players):
            if i == j:
                continue
            other = ratings[opponent["account_id"]]["elo"]
            expectation = 0.5 if before == other else 1 / (1 + 10 ** max(-300, min(300, (other - before) / 400)))
            outcome = 0.5 if ranks[i] == ranks[j] else float(ranks[i] < ranks[j])
            pair_deltas.append(k * (outcome - expectation))
        delta = math.fsum(pair_deltas) / len(pair_deltas) if pair_deltas else 0
        rounded = math.floor(delta + 0.5) if delta >= 0 else math.ceil(delta - 0.5)
        changes.append({"account_id": player["account_id"], "elo_before": before, "elo_after": max(0, before + rounded)})
    return changes


def team_elo_changes(players, ratings):
    """Team match: a team's rating is the mean Elo of its members; each member's change is their own K times the
    mean of (outcome - expectation) against every other team. Equal team placements draw; someone who left early
    scores a loss against every team whatever their team did."""
    teams = {}
    for p in players:
        teams.setdefault(p["team"], []).append(p)
    mean = {t: sum(ratings[m["account_id"]]["elo"] for m in members) / len(members) for t, members in teams.items()}
    place = {t: members[0]["placement"] for t, members in teams.items()}
    changes = []
    for player in players:
        rating = ratings[player["account_id"]]
        before = rating["elo"]
        k = 32 if rating["matches"] < 10 else 24
        mine = player["team"]
        deltas = []
        for other in teams:
            if other == mine:
                continue
            expectation = 1 / (1 + 10 ** max(-300, min(300, (mean[other] - mean[mine]) / 400)))
            if player["left_early"]:
                outcome = 0.0
            else:
                outcome = 0.5 if place[mine] == place[other] else float(place[mine] < place[other])
            deltas.append(k * (outcome - expectation))
        delta = math.fsum(deltas) / len(deltas) if deltas else 0
        rounded = math.floor(delta + 0.5) if delta >= 0 else math.ceil(delta - 0.5)
        changes.append({"account_id": player["account_id"], "elo_before": before, "elo_after": max(0, before + rounded)})
    return changes


class Service:
    def __init__(self, store, internal_key, guest_secret, clock=time.time, admin_users=(), admin_key_pem=None, replay_dir=None):
        self.store = store
        self.replay_dir = replay_dir  # None: replays off (endpoints answer 503)
        # Owner console: only these usernames get a signed, short-lived console token (see admin_token)
        self.admin_users = {u.strip().lower() for u in admin_users if u.strip()}
        self.admin_key = None
        if admin_key_pem and self.admin_users:
            from cryptography.hazmat.primitives import serialization
            self.admin_key = serialization.load_pem_private_key(admin_key_pem, password=None)
        self.internal_key = internal_key.encode("utf-8")
        self._rooms = {}
        self._rooms_lock = threading.Lock()
        self.guest_secret = guest_secret.encode("utf-8")
        self.clock = clock
        self.limits = Limits(clock)
        self.passwords = PasswordHasher()
        self.dummy_hash = self.passwords.hash(secrets.token_urlsafe(32))
        self.wallets = Wallets(clock)
        self.routes = {
            ("POST", "/guest"): self.guest,
            ("POST", "/register"): self.register,
            ("POST", "/login"): self.login,
            ("POST", "/logout"): self.logout,
            ("GET", "/me"): self.me,
            ("GET", "/admin/token"): self.admin_token,
            ("GET", "/progress"): self.get_progress,
            ("PUT", "/progress"): self.put_progress,
            ("GET", "/wallet"): self.get_wallet,
            ("POST", "/wallet"): self.wallet_op,
            ("POST", "/admin/wallets"): self.admin_wallets,
            ("POST", "/mc/link-code"): self.link_code,
            ("GET", "/mc/status"): self.mc_status,
            ("POST", "/mc/unlink"): self.unlink,
            ("POST", "/recover/start"): self.recover_start,
            ("GET", "/recover/status"): self.recover_status,
            ("POST", "/recover/complete"): self.recover_complete,
            ("GET", "/leaderboard"): self.leaderboard,
            ("GET", "/rating"): self.rating,
            ("GET", "/history"): self.history,
            ("POST", "/internal/verify-session"): self.verify_session,
            ("POST", "/internal/mc-confirm"): self.mc_confirm,
            ("POST", "/internal/match-result"): self.match_result,
            ("POST", "/internal/replay"): self.replay_register,
            ("POST", "/internal/room-sync"): self.room_sync,
            ("GET", "/replays"): self.replay_list,
            ("GET", "/replay"): self.replay_info,
        }

    def dispatch(self, method, path, body, query, headers, peer):
        if path.startswith("/internal/"):
            supplied = headers.get("X-Internal-Key", "").encode("utf-8")
            if peer != "127.0.0.1" or not hmac.compare_digest(supplied, self.internal_key):
                raise ApiError(403, "forbidden", "This endpoint is internal.")
        handler = self.routes.get((method, path))
        if not handler:
            raise ApiError(404, "not_found", "Unknown endpoint.")
        authorization = headers.get("Authorization", "")
        token = authorization[7:] if authorization.startswith("Bearer ") else ""
        ip = client_ip(peer, headers.get("X-Forwarded-For"))
        return handler(body, query, token, ip)

    def _issue(self, db, account_id, username):
        token = secrets.token_urlsafe(32)
        now = self.clock()
        db.execute("INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (%s,%s,%s)",
                   token_hash(token), account_id, utc(now + SESSION_SECONDS))
        return {"token": token, "account_id": account_id, "username": username, "expires_in": SESSION_SECONDS}

    def _account(self, db, token):
        if not isinstance(token, str) or not TOKEN.fullmatch(token):
            raise invalid_session()
        row = db.one("SELECT a.id AS account_id, a.username FROM sessions s JOIN accounts a "
                     "ON a.id=s.account_id WHERE s.token_hash=%s AND s.expires_at>%s",
                     token_hash(token), utc(self.clock()))
        if row is None:
            raise invalid_session()
        return row

    def _lock_account(self, db, aid):
        db.one("SELECT id FROM accounts WHERE id=%s FOR UPDATE", aid)

    def _write_progress(self, db, aid, encoded):
        now = utc(self.clock())
        if db.one("SELECT account_id FROM progress WHERE account_id=%s FOR UPDATE", aid):
            db.execute("UPDATE progress SET data=%s,updated_at=%s WHERE account_id=%s", encoded, now, aid)
        else:
            db.execute("INSERT INTO progress (account_id,data,updated_at) VALUES (%s,%s,%s)", aid, encoded, now)
        return {"updated_at": iso(now)}

    def _code(self, db, aid, kind):
        db.execute("UPDATE link_codes SET consumed=1 WHERE account_id=%s AND kind=%s AND consumed=0", aid, kind)
        for _ in range(8):
            letters = "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(4))
            digits = "".join(secrets.choice("23456789") for _ in range(4))
            code = letters + "-" + digits
            try:
                db.execute("INSERT INTO link_codes (code,account_id,kind,expires_at) VALUES (%s,%s,%s,%s)",
                           code, aid, kind, utc(self.clock() + CODE_SECONDS))
            except DUPLICATE_ERRORS as exc:
                if not duplicate(exc):
                    raise
                continue
            return {"code": code, "expires_in": CODE_SECONDS}
        raise ApiError(503, "try_again", "Please try again.")

    def _code_row(self, db, code, *, lock=False):
        if not isinstance(code, str) or not CODE.fullmatch(code):
            return None
        suffix = " FOR UPDATE" if lock else ""
        return db.one("SELECT account_id,kind,used,consumed,expires_at FROM link_codes WHERE code=%s" + suffix, code)

    def _active(self, row):
        if row is None or row["consumed"]:
            return False
        expiry = row["expires_at"]
        if isinstance(expiry, str):
            expiry = datetime.fromisoformat(expiry)
        return expiry > utc(self.clock())

    def _sign(self, payload):
        return hmac.new(self.guest_secret, payload.encode("ascii"), hashlib.sha256).hexdigest()

    def guest(self, body, query, token, ip):
        with self.store.transaction() as db:
            db.execute("INSERT INTO guest_counter (issued_at) VALUES (%s)", utc(self.clock()))
        name = "Guest_" + "".join(secrets.choice(GUEST_CHARS) for _ in range(5))
        payload = f"guest.{name}.{int(self.clock()) + SESSION_SECONDS}.{secrets.token_urlsafe(32)}"
        return {"name": name, "token": payload + "." + self._sign(payload)}

    def register(self, body, query, token, ip):
        self.limits.take(("register", ip), 5)
        username, password = body.get("username"), body.get("password")
        if (not isinstance(username, str) or not USERNAME.fullmatch(username)
                or username.lower().startswith("guest_") or not valid_password(password)):
            raise bad_request("Use a valid username and an 8–128 character password. Guest_ names are reserved.")
        encoded = progress_json(body["progress"]) if "progress" in body else None
        hashed = self.passwords.hash(password)
        try:
            with self.store.transaction() as db:
                aid = db.execute("INSERT INTO accounts (username,pass_hash) VALUES (%s,%s)", username, hashed)
                db.execute("INSERT INTO ratings (account_id) VALUES (%s)", aid)
                carried = json.loads(encoded) if encoded is not None else {}
                # a guest's local Stars come along only up to one day's solo cap; unlocks start fresh (they were local),
                # except the two every guest started with before 2026-12-06 (an existing guest keeps them)
                had = carried.get("unlocked") if isinstance(carried.get("unlocked"), list) else []
                self.wallets.create(db, aid, min(clean_stars(carried.get("stars")), SOLO_DAILY_CAP),
                                    [i for i in LEGACY_UNLOCKED if i in had])
                if encoded is not None:
                    self._write_progress(db, aid, self._strip_wallet(carried))
                return self._issue(db, aid, username)
        except DUPLICATE_ERRORS as exc:
            if not duplicate(exc):
                raise
            raise ApiError(409, "username_taken", "That username is already taken.") from None

    def login(self, body, query, token, ip):
        username, password = body.get("username"), body.get("password")
        key = ("login", ip, username.lower()[:24] if isinstance(username, str) else "")
        ticket = self.limits.take(key, 5)
        with self.store.transaction() as db:
            row = db.one("SELECT id,username,pass_hash FROM accounts WHERE username=%s", username) if isinstance(username, str) and USERNAME.fullmatch(username) else None
        hashed = row["pass_hash"] if row else self.dummy_hash
        valid = False
        if valid_password(password):
            try:
                valid = self.passwords.verify(hashed, password)
            except VerificationError:
                pass
        if not (row and valid):
            raise ApiError(401, "invalid_credentials", "The username or password is incorrect.")
        with self.store.transaction() as db:
            current = db.one("SELECT pass_hash FROM accounts WHERE id=%s FOR UPDATE", row["id"])
            if not current or not hmac.compare_digest(hashed, current["pass_hash"]):
                raise ApiError(401, "invalid_credentials", "The username or password is incorrect.")
            db.execute("UPDATE accounts SET last_login=%s,pass_hash=%s WHERE id=%s", utc(self.clock()),
                       self.passwords.hash(password) if self.passwords.check_needs_rehash(hashed) else hashed, row["id"])
            response = self._issue(db, row["id"], row["username"])
        self.limits.release(key, ticket)
        return response

    def logout(self, body, query, token, ip):
        with self.store.transaction() as db:
            self._account(db, token)
            db.execute("DELETE FROM sessions WHERE token_hash=%s", token_hash(token))
        return {}

    def me(self, body, query, token, ip):
        with self.store.transaction() as db:
            account = self._account(db, token)
            aid = account["account_id"]
            rating = db.one("SELECT elo,matches FROM ratings WHERE account_id=%s", aid)
            linked = db.one("SELECT account_id FROM mc_links WHERE account_id=%s", aid)
        return {**account, **rating, "mc_linked": linked is not None}

    def admin_token(self, body, query, token, ip):
        # RSA-SHA256 signature over "console|<username>|<expiry unix seconds>" for the owner's account only.
        with self.store.transaction() as db:
            account = self._account(db, token)
        name = account["username"].lower()
        if self.admin_key is None or name not in self.admin_users:
            raise ApiError(403, "forbidden", "Not available.")
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        import base64
        payload = "console|%s|%d" % (name, int(self.clock()) + 7 * 86400)
        sig = self.admin_key.sign(payload.encode("utf-8"), padding.PKCS1v15(), hashes.SHA256())
        return {"payload": payload, "sig": base64.b64encode(sig).decode("ascii")}

    def get_progress(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            row = db.one("SELECT data,updated_at FROM progress WHERE account_id=%s", aid)
            wallet = self.wallets.view(self.wallets.get(db, aid))
        if not row:
            return {"data": {}, "updated_at": None, "wallet": wallet}
        data = {**json.loads(row["data"]), "stars": wallet["stars"], "unlocked": wallet["unlocked"]}  # the wallet's, never the blob's
        return {"data": data, "updated_at": iso(row["updated_at"]), "wallet": wallet}

    def put_progress(self, body, query, token, ip):
        progress_json(body.get("data"))
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            self._lock_account(db, aid)
            self.wallets.get(db, aid)  # (seeds an old account's wallet from its stored progress before that is replaced)
            return self._write_progress(db, aid, self._strip_wallet(body["data"]))

    @staticmethod
    def _strip_wallet(data):
        """Progress minus the wallet's fields: Stars and unlocks change only through /wallet and match results."""
        return progress_json({k: v for k, v in data.items() if k not in ("stars", "unlocked")})

    def get_wallet(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            return self.wallets.view(self.wallets.get(db, aid))

    def wallet_op(self, body, query, token, ip):
        op_id = body.get("op_id")
        if not isinstance(op_id, str) or not 8 <= len(op_id) <= OP_ID_MAX or not re.fullmatch(r"[A-Za-z0-9_-]+", op_id):
            raise bad_request("Each wallet operation needs an op_id.")
        if body.get("op") not in ("solo", "buy", "crates", "admin"):
            raise bad_request()
        self.limits.take(("wallet", token[:16]), 120)
        with self.store.transaction() as db:
            account = self._account(db, token)
            aid = account["account_id"]
            if body.get("op") == "admin" and account["username"].lower() not in self.admin_users:
                # the owner console's stars / unlock / lock: only for the ADMIN_USERS accounts
                raise ApiError(403, "forbidden", "Not available.")
            self._lock_account(db, aid)
            seen = db.one("SELECT result FROM wallet_ops WHERE account_id=%s AND op_id=%s", aid, op_id)
            if seen:  # a retry of an operation that already went through: same answer, nothing applied twice
                return {**self.wallets.view(self.wallets.get(db, aid)), "result": json.loads(seen["result"]), "repeat": True}
            wallet, result = self.wallets.apply(db, aid, body)
            db.execute("INSERT INTO wallet_ops (account_id,op_id,result,at) VALUES (%s,%s,%s,%s)",
                       aid, op_id, json.dumps(result, separators=(",", ":")), utc(self.clock()))
            db.execute("DELETE FROM wallet_ops WHERE account_id=%s AND at<%s", aid, utc(self.clock() - 7 * 86400))
            return {**self.wallets.view(wallet), "result": result}

    def admin_wallets(self, body, query, token, ip):
        """Owner console wildcards over saved accounts (ADMIN_USERS only).
        {"op_id", "target": "all" | "others", "stars": n, "add": bool} and/or {"unlock": "all" | "none"}, "dry": count only.
        {"op_id", "undo": op_id of an earlier edit} puts those wallets back. What each wallet held before is kept in
        wallet_ops under the edit's op_id (7 days), which is what undo reads."""
        op_id = body.get("op_id")
        if not isinstance(op_id, str) or not 8 <= len(op_id) <= OP_ID_MAX or not re.fullmatch(r"[A-Za-z0-9_-]+", op_id):
            raise bad_request("Each wallet operation needs an op_id.")
        self.limits.take(("wallet", token[:16]), 120)
        undo, target = body.get("undo"), body.get("target")
        stars, unlock, add = body.get("stars"), body.get("unlock"), bool(body.get("add"))
        if undo is None:
            if target not in ("all", "others") or (stars is None and unlock is None):
                raise bad_request()
            if stars is not None and (type(stars) not in (int, float) or stars != stars or abs(stars) > STARS_LIMIT):
                raise bad_request()
            if unlock not in (None, "all", "none"):
                raise bad_request()
        elif not isinstance(undo, str):
            raise bad_request()
        with self.store.transaction() as db:
            account = self._account(db, token)
            me = account["account_id"]
            if account["username"].lower() not in self.admin_users:
                raise ApiError(403, "forbidden", "Not available.")
            if db.one("SELECT result FROM wallet_ops WHERE account_id=%s AND op_id=%s", me, "adm-" + op_id):
                raise ApiError(409, "repeat", "Already done.")
            changed = 0
            if undo is not None:
                rows = db.all("SELECT account_id, result FROM wallet_ops WHERE op_id=%s", "was-" + undo)
                for row in rows:
                    aid, was = row["account_id"], json.loads(row["result"])
                    w = self.wallets.get(db, aid, lock=True)
                    w["stars"], w["unlocked"] = was["stars"], was["unlocked"]
                    self.wallets.save(db, aid, w)
                    changed += 1
                db.execute("DELETE FROM wallet_ops WHERE op_id=%s", "was-" + undo)
            else:
                ids = [r["id"] for r in db.all("SELECT id FROM accounts ORDER BY id")]
                if target == "others":
                    ids = [i for i in ids if i != me]
                if body.get("dry"):
                    return {"accounts": len(ids), "dry": True}
                for aid in ids:
                    w = self.wallets.get(db, aid, lock=True)
                    was = json.dumps({"stars": w["stars"], "unlocked": w["unlocked"]}, separators=(",", ":"))
                    db.execute("INSERT INTO wallet_ops (account_id,op_id,result,at) VALUES (%s,%s,%s,%s)",
                               aid, "was-" + op_id, was, utc(self.clock()))
                    if stars is not None:
                        w["stars"] = max(0, min(STARS_LIMIT, int(stars) + (w["stars"] if add else 0)))
                    if unlock is not None:
                        w["unlocked"] = clean_unlocked(sorted(ARSENAL) if unlock == "all" else [])
                    self.wallets.save(db, aid, w)
                    changed += 1
            db.execute("INSERT INTO wallet_ops (account_id,op_id,result,at) VALUES (%s,%s,%s,%s)", me, "adm-" + op_id,
                       json.dumps({"op": "admin_all", "changed": changed}), utc(self.clock()))
            mine = self.wallets.view(self.wallets.get(db, me))
        return {"accounts": changed, "wallet": mine}

    def link_code(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            self.limits.take(("link", aid), 5)
            self._lock_account(db, aid)
            if db.one("SELECT account_id FROM mc_links WHERE account_id=%s FOR UPDATE", aid):
                raise ApiError(409, "already_linked", "Minecraft is already linked.")
            return self._code(db, aid, "link")

    def mc_status(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            return {"linked": db.one("SELECT account_id FROM mc_links WHERE account_id=%s", aid) is not None}

    def unlink(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            self._lock_account(db, aid)
            if not db.one("SELECT account_id FROM mc_links WHERE account_id=%s FOR UPDATE", aid):
                raise not_linked()
            db.execute("DELETE FROM mc_links WHERE account_id=%s", aid)
            db.execute("UPDATE link_codes SET consumed=1 WHERE account_id=%s AND consumed=0", aid)
        return {}

    def recover_start(self, body, query, token, ip):
        self.limits.take(("recover", ip), 5)
        username = body.get("username")
        if not isinstance(username, str) or not USERNAME.fullmatch(username):
            raise not_linked()
        with self.store.transaction() as db:
            account = db.one("SELECT id FROM accounts WHERE username=%s FOR UPDATE", username)
            if not account or not db.one("SELECT account_id FROM mc_links WHERE account_id=%s FOR UPDATE", account["id"]):
                raise not_linked()
            return self._code(db, account["id"], "recover")

    def recover_status(self, body, query, token, ip):
        with self.store.transaction() as db:
            row = self._code_row(db, query.get("code"))
        state = "expired"
        if self._active(row) and row["kind"] == "recover":
            state = "confirmed" if row["used"] else "pending"
        return {"state": state}

    def recover_complete(self, body, query, token, ip):
        code, password = body.get("code"), body.get("new_password")
        if not isinstance(code, str) or not CODE.fullmatch(code) or not valid_password(password):
            raise bad_request()
        with self.store.transaction() as db:
            row = self._code_row(db, code)
            self._require_recovery(row)
        hashed = self.passwords.hash(password)
        with self.store.transaction() as db:
            aid = row["account_id"]
            self._lock_account(db, aid)
            self._require_recovery(self._code_row(db, code, lock=True))
            db.execute("UPDATE accounts SET pass_hash=%s WHERE id=%s", hashed, aid)
            db.execute("DELETE FROM sessions WHERE account_id=%s", aid)
            db.execute("UPDATE link_codes SET consumed=1 WHERE account_id=%s AND consumed=0", aid)
        return {}

    def _require_recovery(self, row):
        if not self._active(row) or row["kind"] != "recover":
            raise expired()
        if not row["used"]:
            raise ApiError(403, "not_confirmed", "Confirm this code in Minecraft first.")

    def leaderboard(self, body, query, token, ip):
        try:
            limit = max(1, min(100, int(query.get("limit", "50"))))
        except ValueError:
            raise bad_request() from None
        with self.store.transaction() as db:
            return {"players": db.all("SELECT a.username,r.elo,r.matches FROM ratings r "
                                      "JOIN accounts a ON a.id=r.account_id ORDER BY r.elo DESC,a.id LIMIT %s", limit)}

    def history(self, body, query, token, ip):
        try:
            limit = max(1, min(100, int(query.get("limit", "20"))))
        except ValueError:
            raise bad_request() from None
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            matches = db.all(
                "SELECT m.id AS match_id,m.map,m.ranked,m.ended_at,p.placement,p.team,"
                "p.elo_before,p.elo_after FROM match_players p JOIN matches m ON m.id=p.match_id "
                "WHERE p.account_id=%s ORDER BY m.ended_at DESC,m.id DESC LIMIT %s", aid, limit)
        codes = {}
        if self.replay_dir and matches:
            with self.store.transaction() as db:
                for row in db.all("SELECT r.match_id,r.code FROM replays r JOIN replay_refs f ON f.replay_id=r.id "
                                  "WHERE f.owner_key=%s", "a:%d" % aid):
                    codes[row["match_id"]] = row["code"]
        for match in matches:
            match["ended_at"] = iso(match["ended_at"])
            match["ranked"] = bool(match["ranked"])
            match["replay"] = codes.get(match["match_id"])
        return {"matches": matches}

    def rating(self, body, query, token, ip):
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            return db.one("SELECT elo,matches,wins FROM ratings WHERE account_id=%s", aid)

    def verify_session(self, body, query, token, ip):
        token = body.get("token")
        if isinstance(token, str) and len(token) <= 200:
            parts = token.split(".")
            if len(parts) == 5 and parts[0] == "guest":
                _, name, expiry, nonce, signature = parts
                if (re.fullmatch(r"Guest_[A-Z0-9]{4,10}", name) and re.fullmatch(r"[0-9]{1,12}", expiry)
                        and TOKEN.fullmatch(nonce) and re.fullmatch(r"[0-9a-f]{64}", signature)
                        and hmac.compare_digest(signature, self._sign(".".join(parts[:-1])))
                        and int(expiry) > self.clock()):
                    return {"guest": True, "name": name}
                raise invalid_session()
        with self.store.transaction() as db:
            account = self._account(db, token)
            if body.get("hub_stats") is True:
                rating = db.one("SELECT matches,wins FROM ratings WHERE account_id=%s", account["account_id"])
                return {"username": account["username"], "wins": int(rating["wins"]) if rating else 0,
                        "matches": int(rating["matches"]) if rating else 0}
            wallet = self.wallets.get(db, account["account_id"])
            row = db.one("SELECT data FROM progress WHERE account_id=%s", account["account_id"])
            rating = db.one("SELECT elo FROM ratings WHERE account_id=%s", account["account_id"])
            return {**account, "guest": False, "unlocked": wallet["unlocked"], "cosmetics": worn_cosmetics(row["data"] if row else None),
                    "elo": int(rating["elo"]) if rating else START_ELO}

    def mc_confirm(self, body, query, token, ip):
        code = body.get("code")
        try:
            uuid = str(UUID(body.get("mc_uuid")))
        except (ValueError, AttributeError, TypeError):
            raise bad_request("Invalid Minecraft UUID.") from None
        try:
            with self.store.transaction() as db:
                row = self._code_row(db, code)
                if row is None:
                    raise ApiError(404, "unknown_code", "That code was not found.")
                aid = row["account_id"]
                self._lock_account(db, aid)
                row = self._code_row(db, code, lock=True)
                if not self._active(row):
                    raise expired()
                if row["kind"] == "link":
                    db.execute("INSERT INTO mc_links (account_id,mc_uuid) VALUES (%s,%s)", aid, uuid)
                    db.execute("UPDATE link_codes SET used=1,consumed=1 WHERE code=%s", code)
                else:
                    link = db.one("SELECT mc_uuid FROM mc_links WHERE account_id=%s FOR UPDATE", aid)
                    if not link or not hmac.compare_digest(link["mc_uuid"], uuid):
                        raise ApiError(403, "wrong_player", "Use the Minecraft account linked to this game account.")
                    db.execute("UPDATE link_codes SET used=1 WHERE code=%s", code)
                return {"kind": row["kind"]}
        except DUPLICATE_ERRORS as exc:
            if not duplicate(exc):
                raise
            raise ApiError(409, "already_linked", "The Minecraft or game account is already linked.") from None

    def match_result(self, body, query, token, ip):
        ranked, map_name, players = body.get("ranked"), body.get("map"), body.get("players")
        if (type(ranked) is not bool or not isinstance(map_name, str) or not 1 <= len(map_name) <= 64
                or not isinstance(players, list) or not 1 <= len(players) <= 100):
            raise bad_request()
        dates = []
        for key in ("started_at", "ended_at"):
            try:
                parsed = datetime.fromisoformat(body.get(key))
                if parsed.tzinfo is None:
                    raise ValueError()
                dates.append(parsed.astimezone(timezone.utc).replace(tzinfo=None, microsecond=0))
            except (ValueError, TypeError, OverflowError):
                raise bad_request("Supply ISO8601 times with a timezone.") from None
        if dates[0] > dates[1]:
            raise bad_request("The match must end after it starts.")
        team_mode = body.get("team_mode", False)
        if type(team_mode) is not bool:
            raise bad_request()
        ids = set()
        for player in players:
            if not isinstance(player, dict):
                raise bad_request()
            if team_mode and (type(player.get("team")) is not int or not 0 < player["team"] < 64):
                raise bad_request("Team matches need a team for every player.")
            aid, placement, seconds, share, early = (player.get(key) for key in
                ("account_id", "placement", "survival_secs", "tile_share", "left_early"))
            stars = player.get("stars", 0)
            if type(stars) is not int or not 0 <= stars <= 10**7:
                raise bad_request()
            if (type(aid) is not int or not 0 < aid < 2**64 or aid in ids
                    or type(placement) is not int or not 0 < placement < 2**31
                    or type(seconds) is not int or not 0 <= seconds < 2**31
                    or type(share) not in (int, float) or not 0 <= share <= 1 or type(early) is not bool):
                raise bad_request()
            ids.add(aid)
        with self.store.transaction() as db:
            ratings = {}
            for aid in sorted(ids):
                row = db.one("SELECT elo,matches FROM ratings WHERE account_id=%s FOR UPDATE", aid)
                if not row:
                    raise bad_request("A match player does not have an account.")
                ratings[aid] = row
            changes = ((team_elo_changes if team_mode else elo_changes)(players, ratings)) if ranked else [
                {"account_id": p["account_id"], "elo_before": ratings[p["account_id"]]["elo"],
                 "elo_after": ratings[p["account_id"]]["elo"]} for p in players]
            mid = db.execute("INSERT INTO matches (ranked,map,started_at,ended_at) VALUES (%s,%s,%s,%s)",
                             ranked, map_name, *dates)
            for player, change in zip(players, changes):
                aid = player["account_id"]
                db.execute("INSERT INTO match_players (match_id,account_id,placement,survival_secs,tile_share,"
                           "left_early,elo_before,elo_after,team) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                           mid, aid, player["placement"], player["survival_secs"], player["tile_share"],
                           player["left_early"], change["elo_before"], change["elo_after"],
                           player["team"] if team_mode else None)
                if ranked:
                    db.execute("UPDATE ratings SET elo=%s,matches=matches+1,wins=wins+%s WHERE account_id=%s",
                               change["elo_after"], int(player["placement"] == 1), aid)
                if player.get("stars", 0) > 0:
                    change["stars"] = self.wallets.credit_match(db, aid, player["stars"])["stars"]
                    change["earned"] = player["stars"]
        return {"match_id": mid, "changes": changes}

    # ---- replays: the game server writes the recording into replay_dir, then registers it here ----
    def _replays_on(self):
        if not self.replay_dir:
            raise ApiError(503, "replays_off", "Replays are not available.")

    ROOM_TTL = 6.0
    ROOM_MAX = 8

    def room_sync(self, body, query, token, ip):
        """Public-match rooms (CUSTOM): each game-server process holds one room, so the three fixed rooms (free-for-all,
        World, teams) tell each other what they hold through this endpoint. A room posts its own lobby entries and the
        party sizes of the parties its hub holds, and gets back every other live room's entries, kinds and parties."""
        room, entries, parties = body.get("room"), body.get("entries", []), body.get("parties", {})
        kinds, rkinds = body.get("kinds", []), body.get("ranked_kinds", [])
        if (type(room) is not int or not 1 <= room <= self.ROOM_MAX or not isinstance(entries, list) or len(entries) > 16
                or not isinstance(parties, dict) or len(parties) > 256 or not isinstance(kinds, list) or not isinstance(rkinds, list)
                or any(not isinstance(e, dict) for e in entries)
                or any(not isinstance(k, str) or type(v) is not int for k, v in parties.items())
                or len(json.dumps(entries)) > 32 * 1024):
            raise bad_request()
        now = self.clock()
        with self._rooms_lock:
            self._rooms[room] = {"at": now, "entries": entries, "parties": parties,
                                 "kinds": [k for k in kinds if k in ("ffa", "world", "team")],
                                 "ranked_kinds": [k for k in rkinds if k in ("ffa", "world", "team")]}
            out = {"rooms": [], "kinds": [], "ranked_kinds": [], "parties": {}}
            for n in sorted(self._rooms):
                r = self._rooms[n]
                if now - r["at"] > self.ROOM_TTL:
                    continue
                if n != room:
                    out["rooms"] += [dict(e, room=n) for e in r["entries"]]
                    out["kinds"] += [k for k in r["kinds"] if k not in out["kinds"]]
                    out["ranked_kinds"] += [k for k in r["ranked_kinds"] if k not in out["ranked_kinds"]]
                out["parties"].update(r["parties"])
        return out

    def replay_register(self, body, query, token, ip):
        self._replays_on()
        name, map_name, owners = body.get("file"), body.get("map"), body.get("owners")
        ticks, match_id, meta = body.get("ticks", 0), body.get("match_id"), body.get("meta", {})
        if (not isinstance(name, str) or not REPLAY_FILE.fullmatch(name) or name.startswith(".")
                or not isinstance(map_name, str) or not 1 <= len(map_name) <= 64
                or not isinstance(owners, list) or not 1 <= len(owners) <= 100
                or any(not isinstance(o, str) or not REPLAY_OWNER.fullmatch(o) for o in owners)
                or type(ticks) is not int or not 0 <= ticks < 2**31
                or (match_id is not None and (type(match_id) is not int or not 0 < match_id < 2**63))
                or not isinstance(meta, dict) or len(json.dumps(meta)) > 16 * 1024):
            raise bad_request()
        src = os.path.join(self.replay_dir, name)
        try:
            size = os.path.getsize(src)
        except OSError:
            raise ApiError(404, "no_file", "The replay file is not there.") from None
        if not 0 < size <= REPLAY_MAX_BYTES:
            os.remove(src)
            raise ApiError(413, "too_large", "The replay is empty or too big.")
        code = "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(16))
        os.replace(src, os.path.join(self.replay_dir, code + ".fcr"))
        doomed = []
        with self.store.transaction() as db:
            rid = db.execute("INSERT INTO replays (code,match_id,created_at,size,ticks,map,meta) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                             code, match_id, utc(self.clock()), size, ticks, map_name, json.dumps(meta))
            for owner in sorted(set(owners)):
                db.execute("INSERT INTO replay_refs (replay_id,owner_key) VALUES (%s,%s)", rid, owner)
                keep = REPLAYS_ACCOUNT if owner.startswith("a:") else REPLAYS_GUEST
                old = db.all("SELECT f.replay_id FROM replay_refs f WHERE f.owner_key=%s ORDER BY f.replay_id DESC", owner)
                for row in old[keep:]:
                    db.execute("DELETE FROM replay_refs WHERE replay_id=%s AND owner_key=%s", row["replay_id"], owner)
            for row in db.all("SELECT r.id,r.code FROM replays r WHERE NOT EXISTS "
                              "(SELECT 1 FROM replay_refs f WHERE f.replay_id=r.id)"):
                db.execute("DELETE FROM replays WHERE id=%s", row["id"])
                doomed.append(row["code"])
        for old_code in doomed:
            try:
                os.remove(os.path.join(self.replay_dir, old_code + ".fcr"))
            except OSError:
                pass
        return {"code": code, "size": size}

    @staticmethod
    def _replay_row(row):
        meta = row["meta"]
        return {"code": row["code"], "match_id": row["match_id"], "map": row["map"], "ticks": row["ticks"],
                "size": row["size"], "created_at": iso(row["created_at"]),
                "meta": json.loads(meta) if isinstance(meta, (str, bytes)) else meta,
                "url": "/replays/%s.fcr" % row["code"]}

    def replay_list(self, body, query, token, ip):
        self._replays_on()
        with self.store.transaction() as db:
            aid = self._account(db, token)["account_id"]
            rows = db.all("SELECT r.code,r.match_id,r.map,r.ticks,r.size,r.created_at,r.meta FROM replays r "
                          "JOIN replay_refs f ON f.replay_id=r.id WHERE f.owner_key=%s ORDER BY r.id DESC", "a:%d" % aid)
        return {"replays": [self._replay_row(r) for r in rows]}

    def replay_info(self, body, query, token, ip):
        # public: the 16-character code is the share link
        self._replays_on()
        code = query.get("code", "")
        if not REPLAY_CODE.fullmatch(code):
            raise bad_request()
        with self.store.transaction() as db:
            row = db.one("SELECT code,match_id,map,ticks,size,created_at,meta FROM replays WHERE code=%s", code)
        if not row:
            raise ApiError(404, "not_found", "That replay is gone or never existed.")
        return self._replay_row(row)
