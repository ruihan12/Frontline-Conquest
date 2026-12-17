import re
import json
import os
import sqlite3
import threading
from http.client import HTTPConnection

import pytest

from accounts.__main__ import Handler, Server
from accounts.service import ApiError, Service, elo_changes
from accounts.store import Store, mariadb

KEY = "pytest internal fixture"
GUEST_SECRET = "pytest guest fixture"
PASSWORD = "test-only-password"
UUID = "8a9f3186-a30e-4f1a-9a02-e4464a289143"
OTHER_UUID = "35684d72-084d-4fa5-8297-e9139880c879"

SQLITE_SCHEMA = """
CREATE TABLE accounts (id INTEGER PRIMARY KEY, username TEXT COLLATE NOCASE UNIQUE, pass_hash TEXT, last_login DATETIME);
CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, account_id INTEGER, expires_at DATETIME);
CREATE TABLE ratings (account_id INTEGER PRIMARY KEY, elo INTEGER DEFAULT 1000, matches INTEGER DEFAULT 0, wins INTEGER DEFAULT 0);
CREATE TABLE progress (account_id INTEGER PRIMARY KEY, data TEXT, updated_at DATETIME);
CREATE TABLE mc_links (account_id INTEGER PRIMARY KEY, mc_uuid TEXT UNIQUE);
CREATE TABLE link_codes (code TEXT PRIMARY KEY, account_id INTEGER, kind TEXT, expires_at DATETIME, used INTEGER DEFAULT 0, consumed INTEGER DEFAULT 0);
CREATE TABLE guest_counter (id INTEGER PRIMARY KEY AUTOINCREMENT, issued_at DATETIME);
CREATE TABLE matches (id INTEGER PRIMARY KEY, ranked INTEGER, map TEXT, started_at DATETIME, ended_at DATETIME);
CREATE TABLE match_players (match_id INTEGER, account_id INTEGER, placement INTEGER, survival_secs INTEGER, tile_share REAL, left_early INTEGER, elo_before INTEGER, elo_after INTEGER, team INTEGER);
CREATE TABLE wallets (account_id INTEGER PRIMARY KEY, stars INTEGER NOT NULL DEFAULT 0, unlocked TEXT NOT NULL, solo_day TEXT, solo_today INTEGER NOT NULL DEFAULT 0);
CREATE TABLE replays (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT UNIQUE, match_id INTEGER, created_at DATETIME, size INTEGER, ticks INTEGER, map TEXT, meta TEXT);
CREATE TABLE replay_refs (replay_id INTEGER, owner_key TEXT, PRIMARY KEY (replay_id, owner_key));
CREATE TABLE wallet_ops (account_id INTEGER, op_id TEXT, result TEXT, at DATETIME, PRIMARY KEY (account_id, op_id));
"""


@pytest.fixture
def clock():
    value = [1_780_000_000.0]
    return value


@pytest.fixture
def service(tmp_path, clock):
    if os.environ.get("TEST_MARIADB") == "1":
        store = mariadb(os.environ)
        with store.transaction() as db:
            for table in ("replay_refs", "replays", "wallet_ops", "wallets", "match_players", "matches", "sessions", "progress", "link_codes", "mc_links", "ratings", "accounts", "guest_counter"):
                db.execute("DELETE FROM " + table)
            db.execute("ALTER TABLE guest_counter AUTO_INCREMENT=1")
    else:
        path = tmp_path / "accounts.db"

        def connect():
            connection = sqlite3.connect(path)
            connection.row_factory = sqlite3.Row
            return connection

        with connect() as database:
            database.executescript(SQLITE_SCHEMA)
        store = Store(connect, sqlite=True)
    rdir = tmp_path / "replays"
    rdir.mkdir()
    return Service(store, KEY, GUEST_SECRET, lambda: clock[0], replay_dir=str(rdir))


def call(service, method, path, body=None, *, token="", key=None, query=None, forwarded="198.51.100.5", peer="127.0.0.1"):
    headers = {"Authorization": "Bearer " + token, "X-Forwarded-For": forwarded}
    if key is not None:
        headers["X-Internal-Key"] = key
    return service.dispatch(method, path, body or {}, query or {}, headers, peer)


def error(status, code, action, *args, **kwargs):
    with pytest.raises(ApiError) as result:
        action(*args, **kwargs)
    assert (result.value.status, result.value.code) == (status, code)


def signup(service, username="Player_1", **extra):
    return call(service, "POST", "/register", {"username": username, "password": PASSWORD, **extra})


def test_registration_login_logout(service):
    error(400, "bad_request", signup, service, "gUeSt_001")
    account = signup(service, progress={"stars": 123})
    token = account["token"]
    aid = account["account_id"]
    assert account["expires_in"] == 2592000
    with service.store.transaction() as db:
        assert db.one("SELECT pass_hash FROM accounts WHERE id=%s", aid)["pass_hash"].startswith("$argon2id$")
        assert db.one("SELECT token_hash FROM sessions WHERE account_id=%s", aid)["token_hash"] != token
    error(409, "username_taken", signup, service, "player_1")
    assert call(service, "GET", "/me", token=token) == {
        "account_id": aid, "username": "Player_1", "elo": 1000, "matches": 0, "mc_linked": False,
    }
    signed_in = call(service, "POST", "/login", {"username": "PLAYER_1", "password": PASSWORD})
    assert signed_in["token"] != token
    assert call(service, "POST", "/logout", token=token) == {}
    error(401, "invalid_session", call, service, "GET", "/me", token=token)
    assert call(service, "GET", "/rating", token=signed_in["token"])["wins"] == 0


def test_rate_limits_and_proxy_hop(service, clock):
    for i in range(5):
        error(401, "invalid_credentials", call, service, "POST", "/login",
              {"username": "Example", "password": PASSWORD}, forwarded=f"192.0.2.{i + 1}, 198.51.100.5")
    error(429, "rate_limited", call, service, "POST", "/login", {"username": "example", "password": PASSWORD})
    error(401, "invalid_credentials", call, service, "POST", "/login", {"username": "Another", "password": PASSWORD})
    clock[0] += 600
    error(401, "invalid_credentials", call, service, "POST", "/login", {"username": "Example", "password": PASSWORD})
    token = signup(service)["token"]
    for _ in range(5):
        call(service, "POST", "/mc/link-code", token=token)
        error(404, "not_linked", call, service, "POST", "/recover/start", {"username": "Unknown"})
    error(429, "rate_limited", call, service, "POST", "/mc/link-code", token=token)
    error(429, "rate_limited", call, service, "POST", "/recover/start", {"username": "Unknown"})
    for index in range(4):
        error(400, "bad_request", signup, service, f"Guest_{index}")
    error(429, "rate_limited", signup, service, "Player_2")


FRESH = {"stars": 0, "unlocked": [], "solo_left": 25000}  # nothing owned at the start since 2026-12-06


def test_progress(service):
    token = signup(service)["token"]
    assert call(service, "GET", "/progress", token=token) == {"data": {}, "updated_at": None, "wallet": FRESH}
    original = {"stars": 5000, "unlocked": ["rail"], "cosmetics": {"skin": "a"}}
    saved = call(service, "PUT", "/progress", {"data": original}, token=token)
    # Stars and unlocks in the blob are ignored: the wallet's own values come back
    assert call(service, "GET", "/progress", token=token) == {
        "data": {"cosmetics": {"skin": "a"}, "stars": 0, "unlocked": []}, **saved, "wallet": FRESH}
    error(413, "too_large", call, service, "PUT", "/progress", {"data": {"v": "é" * 32768}}, token=token)
    assert call(service, "GET", "/progress", token=token)["data"]["cosmetics"] == {"skin": "a"}


def op(service, token, n, **body):
    return call(service, "POST", "/wallet", {"op_id": "op-%08d" % n, **body}, token=token)


def test_wallet_solo_cap_buy_crates(service, clock):
    clock[0] = 1_780_000_000.0 - (1_780_000_000 % 86400) + 3600  # 01:00 UTC
    token = signup(service, progress={"stars": 99999, "unlocked": ["rail"]})["token"]
    # a guest's local Stars come along only up to one day's cap, and its unlocks don't
    assert call(service, "GET", "/wallet", token=token) == {"stars": 25000, "unlocked": [], "solo_left": 25000}
    r = op(service, token, 1, op="solo", stars=20000)
    assert (r["stars"], r["solo_left"], r["result"]["credited"]) == (45000, 5000, 20000)
    r = op(service, token, 2, op="solo", stars=9000)
    assert (r["stars"], r["solo_left"], r["result"]["credited"]) == (50000, 0, 5000)
    assert op(service, token, 2, op="solo", stars=9000)["repeat"] is True  # a retry is not paid twice
    assert op(service, token, 3, op="solo", stars=100)["result"]["credited"] == 0
    assert call(service, "GET", "/wallet", token=token)["stars"] == 50000
    clock[0] += 23 * 3600  # the next UTC day
    assert call(service, "GET", "/wallet", token=token)["solo_left"] == 25000
    r = op(service, token, 4, op="buy", id="art")
    assert r["result"]["ok"] and r["stars"] == 5000 and "art" in r["unlocked"]  # 50,000 - 50,000 + 5,000 bonus
    assert not op(service, token, 5, op="buy", id="art")["result"]["ok"]  # already owned
    assert not op(service, token, 6, op="buy", id="rail")["result"]["ok"]  # can't afford
    assert not op(service, token, 7, op="buy", id="nope")["result"]["ok"]
    assert not op(service, token, 8, op="crates", count=2)["result"]["ok"]  # 6,000 > 5,000
    r = op(service, token, 9, op="crates", count=1)
    assert r["result"]["ok"] and r["stars"] == 2000
    error(400, "bad_request", call, service, "POST", "/wallet", {"op": "solo", "stars": 5}, token=token)
    error(400, "bad_request", call, service, "POST", "/wallet", {"op_id": "op-00000010", "op": "gift"}, token=token)
    error(401, "invalid_session", call, service, "GET", "/wallet", token="x" * 43)


def test_hub_stats_verifies_session_and_returns_only_public_fields(service):
    account = signup(service)
    with service.store.transaction() as db:
        db.execute("UPDATE ratings SET wins=10,matches=20 WHERE account_id=%s", account["account_id"])
    body = {"token": account["token"], "hub_stats": True}
    error(403, "forbidden", call, service, "POST", "/internal/verify-session", body)
    assert call(service, "POST", "/internal/verify-session", body, key=KEY) == {
        "username": account["username"], "wins": 10, "matches": 20,
    }


def test_wallet_seeded_from_old_progress(service):
    account = signup(service)
    token, aid = account["token"], account["account_id"]
    with service.store.transaction() as db:  # an account from before the wallet: no row, Stars in its progress
        db.execute("DELETE FROM wallets WHERE account_id=%s", aid)
        db.execute("INSERT INTO progress (account_id,data,updated_at) VALUES (%s,%s,%s)", aid,
                   json.dumps({"stars": 70000, "unlocked": ["x2", "bogus"]}), "2026-11-01 00:00:00")
    assert call(service, "GET", "/wallet", token=token) == {"stars": 70000, "unlocked": ["mega", "reinf", "x2"], "solo_left": 25000}


def test_new_accounts_buy_mega_and_reinf_old_ones_keep_them(service):
    # owner 2026-12-06: newcomers buy Mega Nuke (20k) and Reinforcements (40k); accounts and guests from before keep them
    fresh = signup(service, "Player_3")["token"]
    assert call(service, "GET", "/wallet", token=fresh)["unlocked"] == []
    op(service, fresh, 1, op="solo", stars=25000)
    r = op(service, fresh, 2, op="buy", id="mega")
    assert r["result"]["ok"] and r["unlocked"] == ["mega"] and r["stars"] == 5000
    assert not op(service, fresh, 3, op="buy", id="reinf")["result"]["ok"]  # 40,000 > 5,000
    # a guest from before the change registers: the two it started with come along, nothing else it claims does
    old_guest = signup(service, "Player_4", progress={"stars": 10, "unlocked": ["mega", "reinf", "rail"]})["token"]
    assert call(service, "GET", "/wallet", token=old_guest)["unlocked"] == ["mega", "reinf"]
    # an account from before the wallet with no progress stored at all still keeps both
    account = signup(service, "Player_5")
    with service.store.transaction() as db:
        db.execute("DELETE FROM wallets WHERE account_id=%s", account["account_id"])
    assert call(service, "GET", "/wallet", token=account["token"])["unlocked"] == ["mega", "reinf"]
    # a stored wallet keeps exactly what it holds (rows written before the change list both)
    with service.store.transaction() as db:
        db.execute("UPDATE wallets SET unlocked=%s WHERE account_id=%s", json.dumps(["mega", "reinf", "x2"]), account["account_id"])
    assert call(service, "GET", "/wallet", token=account["token"])["unlocked"] == ["mega", "reinf", "x2"]


def test_wallet_match_credit_and_verify(service):
    account = signup(service)
    token, aid = account["token"], account["account_id"]
    op(service, token, 1, op="solo", stars=25000)
    op(service, token, 2, op="buy", id="reload")
    assert call(service, "POST", "/internal/verify-session", {"token": token}, key=KEY)["unlocked"] == ["reload"]
    body = {"ranked": False, "map": "World", "started_at": "2026-11-29T10:00:00+00:00", "ended_at": "2026-11-29T10:20:00+00:00",
            "players": [{"account_id": aid, "placement": 1, "survival_secs": 1200, "tile_share": 0.5, "left_early": False, "stars": 4000}]}
    r = call(service, "POST", "/internal/match-result", body, key=KEY)
    assert r["changes"][0]["stars"] == 19000 and r["changes"][0]["earned"] == 4000  # online Stars skip the solo cap
    assert call(service, "GET", "/wallet", token=token)["solo_left"] == 0
    body["players"][0]["stars"] = -1
    error(400, "bad_request", call, service, "POST", "/internal/match-result", body, key=KEY)


def test_verify_wears_saved_cosmetics(service):
    token = signup(service)["token"]
    verify = lambda: call(service, "POST", "/internal/verify-session", {"token": token}, key=KEY)["cosmetics"]
    assert verify() == {"skin": "", "flag": ""}  # no progress yet
    progress = {"cosmetics": {"owned": {"stripes": True, "flag_fr": True}, "skin": "stripes", "flag": "flag_fr"}}
    call(service, "PUT", "/progress", {"data": progress}, token=token)
    assert verify() == {"skin": "stripes", "flag": "flag_fr"}
    progress["cosmetics"].update(skin="dots", flag="flag_jp")  # equipped but not owned
    call(service, "PUT", "/progress", {"data": progress}, token=token)
    assert verify() == {"skin": "", "flag": ""}


def test_guest_verify(service, clock):
    guest = call(service, "POST", "/guest")
    assert re.fullmatch(r"Guest_[A-HJ-NP-Z2-9]{5}", guest["name"])
    assert call(service, "POST", "/guest")["name"] != guest["name"]
    body = {"token": guest["token"]}
    error(403, "forbidden", call, service, "POST", "/internal/verify-session", body)
    error(403, "forbidden", call, service, "POST", "/internal/verify-session", body, key="wrong")
    error(403, "forbidden", call, service, "POST", "/internal/verify-session", body, key=KEY, peer="198.51.100.5")
    assert call(service, "POST", "/internal/verify-session", body, key=KEY) == {"guest": True, "name": guest["name"]}
    forged = guest["token"].replace(guest["name"], "Guest_AAAAA", 1)
    error(401, "invalid_session", call, service, "POST", "/internal/verify-session", {"token": forged}, key=KEY)
    clock[0] += 2592000
    error(401, "invalid_session", call, service, "POST", "/internal/verify-session", body, key=KEY)


def test_link_and_recover(service, clock):
    token = signup(service)["token"]
    error(404, "not_linked", call, service, "POST", "/recover/start", {"username": "Player_1"})
    link = call(service, "POST", "/mc/link-code", token=token)["code"]
    error(404, "unknown_code", call, service, "POST", "/internal/mc-confirm", {"code": "?", "mc_uuid": UUID}, key=KEY)
    clock[0] += 600
    error(410, "code_expired", call, service, "POST", "/internal/mc-confirm", {"code": link, "mc_uuid": UUID}, key=KEY)
    link = call(service, "POST", "/mc/link-code", token=token)["code"]
    assert call(service, "POST", "/internal/mc-confirm", {"code": link, "mc_uuid": UUID}, key=KEY) == {"kind": "link"}
    assert call(service, "GET", "/mc/status", token=token) == {"linked": True}
    error(409, "already_linked", call, service, "POST", "/mc/link-code", token=token)
    other = signup(service, "Player_2")["token"]
    other_link = call(service, "POST", "/mc/link-code", token=other)["code"]
    error(409, "already_linked", call, service, "POST", "/internal/mc-confirm",
          {"code": other_link, "mc_uuid": UUID}, key=KEY)
    recovery = call(service, "POST", "/recover/start", {"username": "Player_1"})["code"]
    status = lambda: call(service, "GET", "/recover/status", query={"code": recovery})["state"]
    assert status() == "pending"
    reset = {"code": recovery, "new_password": "fixture-new-password"}
    error(403, "not_confirmed", call, service, "POST", "/recover/complete", reset)
    error(403, "wrong_player", call, service, "POST", "/internal/mc-confirm", {"code": recovery, "mc_uuid": OTHER_UUID}, key=KEY)
    assert call(service, "POST", "/internal/mc-confirm", {"code": recovery, "mc_uuid": UUID}, key=KEY) == {"kind": "recover"}
    assert status() == "confirmed"
    second = call(service, "POST", "/login", {"username": "Player_1", "password": PASSWORD})["token"]
    assert call(service, "POST", "/recover/complete", reset) == {}
    assert status() == "expired"
    error(410, "code_expired", call, service, "POST", "/recover/complete", reset)
    for prior in (token, second):
        error(401, "invalid_session", call, service, "GET", "/me", token=prior)
    current = call(service, "POST", "/login", {"username": "Player_1", "password": reset["new_password"]})["token"]
    assert call(service, "POST", "/mc/unlink", token=current) == {}
    error(404, "not_linked", call, service, "POST", "/mc/unlink", token=current)


@pytest.mark.parametrize("placements,early,played,expected", [
    ([1, 2], [False, False], [0, 0], [1016, 984]),
    ([1, 2, 3], [False] * 3, [0] * 3, [1016, 1000, 984]),
    ([1, 1], [False] * 2, [0] * 2, [1000, 1000]),
    ([1, 2], [True, False], [0] * 2, [984, 1016]),
    ([1, 2], [False] * 2, [9, 10], [1016, 988]),
])
def test_elo(placements, early, played, expected):
    players = [{"account_id": i, "placement": p, "left_early": early[i]} for i, p in enumerate(placements)]
    ratings = {i: {"elo": 1000, "matches": n} for i, n in enumerate(played)}
    assert [line["elo_after"] for line in elo_changes(players, ratings)] == expected


def test_match_transaction(service):
    first = signup(service)
    second = signup(service, "Player_2")
    body = {"ranked": True, "map": "World", "started_at": "2026-11-24T12:00:00Z",
            "ended_at": "2026-11-24T12:30:00Z", "players": [
                {"account_id": a["account_id"], "placement": i, "survival_secs": 1800,
                 "tile_share": 0.81 if i == 1 else 0.19, "left_early": False}
                for i, a in enumerate((first, second), 1)]}
    result = call(service, "POST", "/internal/match-result", body, key=KEY)
    assert [x["elo_after"] for x in result["changes"]] == [1016, 984]
    body["ranked"] = False
    result = call(service, "POST", "/internal/match-result", body, key=KEY)
    assert all(x["elo_before"] == x["elo_after"] for x in result["changes"])
    assert call(service, "GET", "/rating", token=first["token"]) == {"elo": 1016, "matches": 1, "wins": 1}
    assert call(service, "GET", "/leaderboard", query={"limit": "1"}) == {
        "players": [{"username": "Player_1", "elo": 1016, "matches": 1}]}
    body["players"][1]["account_id"] = 9999
    error(400, "bad_request", call, service, "POST", "/internal/match-result", body, key=KEY)
    with service.store.transaction() as db:
        assert db.one("SELECT COUNT(*) AS total FROM matches")["total"] == 2
        assert db.one("SELECT COUNT(*) AS total FROM match_players")["total"] == 4


def test_http_transport(service):
    with Server(("127.0.0.1", 0), Handler) as server:
        server.service = service
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            connection = HTTPConnection(*server.server_address, timeout=3)
            connection.request("POST", "/api/v1/guest", "{}")
            response = connection.getresponse()
            assert response.status == 200 and re.fullmatch(r"Guest_[A-HJ-NP-Z2-9]{5}", json.load(response)["name"])
            connection.request("POST", "/api/v1/guest", headers={"Content-Length": "131073"})
            response = connection.getresponse()
            assert (response.status, json.load(response)["error"]) == (413, "too_large")
            connection.close()
        finally:
            server.shutdown()
            thread.join()


def test_team_elo():
    from accounts.service import team_elo_changes
    # 2v2, equal ratings: the winners gain 16, the losers lose 16
    players = [{"account_id": i, "team": 1 if i < 3 else 2, "placement": 1 if i < 3 else 2, "left_early": False} for i in (1, 2, 3, 4)]
    ratings = {i: {"elo": 1000, "matches": 20 if i < 3 else 20} for i in (1, 2, 3, 4)}
    out = {c["account_id"]: c["elo_after"] for c in team_elo_changes(players, ratings)}
    assert out == {1: 1012, 2: 1012, 3: 988, 4: 988}
    # a stronger winning team gains less than an even one would
    ratings = {1: {"elo": 1400, "matches": 20}, 2: {"elo": 1400, "matches": 20}, 3: {"elo": 1000, "matches": 20}, 4: {"elo": 1000, "matches": 20}}
    out = {c["account_id"]: c["elo_after"] - ratings[c["account_id"]]["elo"] for c in team_elo_changes(players, ratings)}
    assert 0 < out[1] < 12 and out[3] < 0 and out[1] == out[2]
    # a leaver on the winning team still loses, the rest of the team wins
    players[1]["left_early"] = True
    out = {c["account_id"]: c["elo_after"] for c in team_elo_changes(players, {i: {"elo": 1000, "matches": 20} for i in (1, 2, 3, 4)})}
    assert out[1] == 1012 and out[2] < 1000


def test_team_match_needs_teams(service):
    first = signup(service)
    second = signup(service, "Player_2")
    body = {"ranked": True, "team_mode": True, "map": "World", "started_at": "2026-11-24T12:00:00Z",
            "ended_at": "2026-11-24T12:30:00Z", "players": [
                {"account_id": a["account_id"], "placement": i, "survival_secs": 1800, "tile_share": 0.4,
                 "left_early": False} for i, a in enumerate((first, second), 1)]}
    with pytest.raises(ApiError):
        call(service, "POST", "/internal/match-result", body, key=KEY)
    for i, pl in enumerate(body["players"], 1):
        pl["team"] = i
    result = call(service, "POST", "/internal/match-result", body, key=KEY)
    assert [x["elo_after"] for x in result["changes"]] == [1016, 984]


def test_match_history_contains_team(service):
    first = signup(service)
    second = signup(service, "Player_2")
    players = [
        {"account_id": a["account_id"], "placement": i, "team": i,
         "survival_secs": 7, "tile_share": 0.5, "left_early": False}
        for i, a in enumerate((first, second), 1)
    ]
    body = {"ranked": True, "map": "World", "started_at": "2026-11-24T12:00:00Z",
            "ended_at": "2026-11-24T12:30:00Z", "team_mode": True, "players": players}
    call(service, "POST", "/internal/match-result", body, key=KEY)
    body["ranked"] = False
    body["team_mode"] = False
    call(service, "POST", "/internal/match-result", body, key=KEY)
    history = call(service, "GET", "/history", token=second["token"])["matches"]
    assert [(row["team"], row["ranked"], row["placement"]) for row in history] == [
        (None, False, 2), (2, True, 2),
    ]
    assert history[1]["ended_at"] == "2026-11-24T12:30:00Z"
    error(401, "invalid_session", call, service, "GET", "/history")


def test_admin_token(service, clock):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding, rsa
    import base64
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    service.admin_users = {"owner_1"}
    service.admin_key = serialization.load_pem_private_key(pem, password=None)
    owner = signup(service, "Owner_1")["token"]
    other = signup(service, "Player_2")["token"]
    got = call(service, "GET", "/admin/token", token=owner)
    private.public_key().verify(base64.b64decode(got["sig"]), got["payload"].encode(), padding.PKCS1v15(), hashes.SHA256())
    assert got["payload"].startswith("console|owner_1|")
    error(403, "forbidden", call, service, "GET", "/admin/token", token=other)


def test_wallet_admin_op(service):
    # the owner console's stars / unlock / lock write the wallet, only for an ADMIN_USERS account
    service.admin_users = {"owner_1"}
    owner = signup(service, "Owner_1")["token"]
    other = signup(service, "Player_2")["token"]
    r = op(service, owner, 1, op="admin", stars=123456, unlocked=["rail", "art", "bogus"])
    assert r["result"]["ok"] and r["stars"] == 123456 and r["unlocked"] == ["rail", "art"]
    r = op(service, owner, 2, op="admin", stars=0, unlocked=[])
    assert (r["stars"], r["unlocked"]) == (0, [])
    r = op(service, owner, 3, op="admin", stars=7)
    assert (r["stars"], r["unlocked"]) == (7, [])
    error(403, "forbidden", call, service, "POST", "/wallet", {"op_id": "op-00000004", "op": "admin", "stars": 9}, token=other)
    assert call(service, "GET", "/wallet", token=other)["stars"] == 0


def test_admin_wallets_everyone_and_undo(service):
    service.admin_users = {"owner_1"}
    owner = signup(service, "Owner_1")["token"]
    other = signup(service, "Player_2")["token"]
    op(service, owner, 1, op="admin", stars=100)

    def bulk(token, op_id, **body):
        return call(service, "POST", "/admin/wallets", {"op_id": "bulk-%08d" % op_id, **body}, token=token)

    def stars(token):
        return call(service, "GET", "/wallet", token=token)["stars"]

    error(403, "forbidden", bulk, other, 1, target="all", stars=5)
    assert bulk(owner, 1, target="all", stars=5, dry=True) == {"accounts": 2, "dry": True} and stars(other) == 0
    assert bulk(owner, 2, target="others", stars=50, add=True)["accounts"] == 1
    assert (stars(owner), stars(other)) == (100, 50)
    r = bulk(owner, 3, target="all", stars=7, unlock="all")
    assert r["accounts"] == 2 and r["wallet"]["stars"] == 7 and "rail" in r["wallet"]["unlocked"]
    assert (stars(owner), stars(other)) == (7, 7)
    error(409, "repeat", bulk, owner, 3, target="all", stars=1)
    assert bulk(owner, 4, undo="bulk-00000003")["accounts"] == 2
    assert (stars(owner), stars(other)) == (100, 50)
    assert "rail" not in call(service, "GET", "/wallet", token=other)["unlocked"]
    error(400, "bad_request", bulk, owner, 5, target="everyone", stars=1)


def drop_replay(service, name, size=100):
    with open(os.path.join(service.replay_dir, name), "wb") as f:
        f.write(b"x" * size)


def register_replay(service, name, owners, **extra):
    drop_replay(service, name)
    return call(service, "POST", "/internal/replay", {"file": name, "map": "world", "ticks": 1234, "owners": owners,
                                                      "meta": {"players": 3}, **extra}, key=KEY)


def test_replay_retention_accounts_keep_five_guests_one(service):
    me = signup(service, "Replay_Me")
    other = signup(service, "Replay_Other")
    codes = []
    for i in range(7):
        r = register_replay(service, "tmp%d.bin" % i, ["a:%d" % me["account_id"], "g:GUEST1"] + (["a:%d" % other["account_id"]] if i == 6 else []))
        codes.append(r["code"])
    listed = call(service, "GET", "/replays", token=me["token"])["replays"]
    assert [r["code"] for r in listed] == codes[:1:-1]  # newest first, the oldest two are gone
    assert len(listed) == 5 and listed[0]["meta"] == {"players": 3} and listed[0]["url"].endswith(".fcr")
    files = sorted(os.listdir(service.replay_dir))
    assert files == sorted(c + ".fcr" for c in codes[2:])  # pruned files are deleted from disk
    # the guest keeps only the newest; their older replays held by nobody are gone, the shared newest survives
    assert call(service, "GET", "/replay", query={"code": codes[6]})["map"] == "world"
    error(404, "not_found", call, service, "GET", "/replay", query={"code": codes[0]})
    # the other account kept the one it was in
    assert [r["code"] for r in call(service, "GET", "/replays", token=other["token"])["replays"]] == [codes[6]]


def test_replay_validation_and_auth(service):
    drop_replay(service, "ok.bin")
    error(403, "forbidden", call, service, "POST", "/internal/replay", {"file": "ok.bin", "map": "w", "owners": ["g:A"]}, key="nope")
    error(400, "bad_request", call, service, "POST", "/internal/replay", {"file": "../etc/passwd", "map": "w", "owners": ["g:A"]}, key=KEY)
    error(400, "bad_request", call, service, "POST", "/internal/replay", {"file": "ok.bin", "map": "w", "owners": ["x:1"]}, key=KEY)
    error(404, "no_file", call, service, "POST", "/internal/replay", {"file": "missing.bin", "map": "w", "owners": ["g:A"]}, key=KEY)
    error(400, "bad_request", call, service, "GET", "/replay", query={"code": "short"})
    error(401, "invalid_session", call, service, "GET", "/replays")
    service.replay_dir = None
    error(503, "replays_off", call, service, "GET", "/replays")


def test_history_carries_replay_code(service):
    me = signup(service, "Replay_Hist")
    result = call(service, "POST", "/internal/match-result", {"ranked": False, "map": "world", "started_at": "2026-12-07T10:00:00Z",
                  "ended_at": "2026-12-07T10:20:00Z", "players": [{"account_id": me["account_id"], "placement": 1,
                  "survival_secs": 1200, "tile_share": 0.5, "left_early": False}]}, key=KEY)
    code = register_replay(service, "m.bin", ["a:%d" % me["account_id"]], match_id=result["match_id"])["code"]
    history = call(service, "GET", "/history", token=me["token"])["matches"]
    assert history[0]["replay"] == code


def test_wallet_prices_match_the_game_arsenal():
    # a game Arsenal id missing here is refused on buy and stripped from the saved list (EMP was, 2026-12-08)
    from accounts import wallet
    src = open(os.path.join(os.path.dirname(__file__), "..", "..", "..", "game", "state.gd")).read()
    game = {m.group(1): int(m.group(2)) for m in re.finditer(r'\{"id": "(\w+)", "k": -?\d+, "name": "[^"]*", "desc": "[^"]*", "b": \[[^\]]*\], "cost": (\d+)\}', src)}
    assert game and set(game) <= set(wallet.ARSENAL)
    for key, cost in game.items():
        assert wallet.ARSENAL[key] == cost, key


def test_room_sync_shares_rooms_and_parties(service, clock):
    e1 = {"id": "m1", "mode": "ffa", "map": "europe", "players": 1}
    e2 = {"id": "m2", "mode": "world", "map": "world", "players": 0}
    a = call(service, "POST", "/internal/room-sync", {"room": 1, "entries": [e1], "kinds": ["ffa"], "parties": {"pk1": 3}}, key=KEY)
    assert a["rooms"] == [] and a["parties"] == {"pk1": 3}
    b = call(service, "POST", "/internal/room-sync", {"room": 2, "entries": [e2], "kinds": ["world"], "ranked_kinds": ["world"]}, key=KEY)
    assert b["rooms"] == [dict(e1, room=1)] and b["kinds"] == ["ffa"] and b["parties"] == {"pk1": 3}
    a = call(service, "POST", "/internal/room-sync", {"room": 1, "entries": [e1], "kinds": ["ffa"]}, key=KEY)
    assert a["rooms"] == [dict(e2, room=2)] and a["ranked_kinds"] == ["world"]
    clock[0] += 7  # a room that stopped syncing drops out
    c = call(service, "POST", "/internal/room-sync", {"room": 3, "entries": []}, key=KEY)
    assert c["rooms"] == [] and c["parties"] == {}
    error(400, "bad_request", call, service, "POST", "/internal/room-sync", {"room": 99, "entries": []}, key=KEY)
    error(403, "forbidden", call, service, "POST", "/internal/room-sync", {"room": 1, "entries": []}, key="wrong")
