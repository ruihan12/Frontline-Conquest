"""Server-held Star wallet: an account's Stars and Arsenal unlocks live here, not in the client's progress blob.

Solo matches (the server can't check them) earn at most SOLO_DAILY_CAP Stars per account per UTC day; online
matches are credited by the match server through /internal/match-result. Prices mirror game/state.gd ARSENAL and
game/cosmetics.gd (keep them in step)."""
import json

SOLO_DAILY_CAP = 25000          # owner pick 2026-11-29: "Cap solo stars to 25k" (per account, per UTC day)
MATCH_STARS_LIMIT = 200000      # sanity bound on one online match's payout from the match server
STARS_LIMIT = 10**12
DEFAULT_UNLOCKED = ()           # owner 2026-12-06: newcomers buy Mega Nuke and Reinforcements like the rest
LEGACY_UNLOCKED = ("mega", "reinf")  # what every account started with before 2026-12-06; accounts from then keep them
ARSENAL = {"mega": 20000, "scatter": 40000, "reinf": 40000, "art": 50000, "air": 200000, "rail": 500000,
           "x2": 15000, "reload": 10000, "emp": 30000}  # emp: v1.2 (game/state.gd ARSENAL); a missing id is refused on buy and stripped from the saved list
UNLOCK_BONUS = {"art": 5000, "air": 5000}  # upstream: Artillery and Air Strike pay +5,000 Stars with the unlock
CRATE_COST = 3000
PACK_SIZE = 10
PACK_COST = 27500
OP_ID_MAX = 64


def crates_cost(count):
    return PACK_COST if count == PACK_SIZE else count * CRATE_COST


def clean_unlocked(value, base=DEFAULT_UNLOCKED):
    out = list(base)
    if isinstance(value, list):
        for item in value[:32]:
            if isinstance(item, str) and item in ARSENAL and item not in out:
                out.append(item)
    return out


def clean_stars(value, limit=STARS_LIMIT):
    if type(value) in (int, float) and value == value and value > 0:
        return int(min(value, limit))
    return 0


class Wallets:
    """Row access for the wallets table; every method runs inside the caller's transaction."""

    def __init__(self, clock):
        self.clock = clock

    def today(self):
        import time
        return time.strftime("%Y-%m-%d", time.gmtime(self.clock()))

    def get(self, db, aid, *, lock=False):
        row = db.one("SELECT stars,unlocked,solo_day,solo_today FROM wallets WHERE account_id=%s" + (" FOR UPDATE" if lock else ""), aid)
        if row is None:
            # first touch of an account made before the wallet existed: start from its stored progress, once. Every
            # account since schema v6 gets its row at register, so this one is old: it keeps the starting unlocks
            seed = db.one("SELECT data FROM progress WHERE account_id=%s", aid)
            data = json.loads(seed["data"]) if seed else {}
            data = data if isinstance(data, dict) else {}
            self.create(db, aid, clean_stars(data.get("stars")), clean_unlocked(data.get("unlocked"), LEGACY_UNLOCKED))
            row = db.one("SELECT stars,unlocked,solo_day,solo_today FROM wallets WHERE account_id=%s" + (" FOR UPDATE" if lock else ""), aid)
        unlocked = json.loads(row["unlocked"]) if isinstance(row["unlocked"], str) else row["unlocked"]
        day = str(row["solo_day"])[:10] if row["solo_day"] is not None else ""
        solo_today = int(row["solo_today"]) if day == self.today() else 0
        return {"stars": int(row["stars"]), "unlocked": clean_unlocked(unlocked), "solo_today": solo_today}

    def create(self, db, aid, stars, unlocked):
        db.execute("INSERT INTO wallets (account_id,stars,unlocked,solo_day,solo_today) VALUES (%s,%s,%s,NULL,0)",
                   aid, int(stars), json.dumps(clean_unlocked(unlocked), separators=(",", ":")))

    def save(self, db, aid, w):
        db.execute("UPDATE wallets SET stars=%s,unlocked=%s,solo_day=%s,solo_today=%s WHERE account_id=%s",
                   int(w["stars"]), json.dumps(w["unlocked"], separators=(",", ":")), self.today(), int(w["solo_today"]), aid)

    def view(self, w):
        return {"stars": w["stars"], "unlocked": list(w["unlocked"]), "solo_left": max(0, SOLO_DAILY_CAP - w["solo_today"])}

    def credit_match(self, db, aid, stars):
        w = self.get(db, aid, lock=True)
        w["stars"] = min(STARS_LIMIT, w["stars"] + clean_stars(stars, MATCH_STARS_LIMIT))
        self.save(db, aid, w)
        return w

    def apply(self, db, aid, op):
        """One client operation: {"op": "solo", "stars": n} | {"op": "buy", "id": x} | {"op": "crates", "count": n}
        | {"op": "admin", "stars": n, "unlocked": [...]} (the owner console; the service checks ADMIN_USERS first).
        Returns (wallet, result) where result says what happened; refused ops change nothing."""
        w = self.get(db, aid, lock=True)
        kind = op.get("op")
        result = {"op": kind, "ok": False}
        if kind == "solo":
            want = clean_stars(op.get("stars"), MATCH_STARS_LIMIT)
            got = min(want, max(0, SOLO_DAILY_CAP - w["solo_today"]))
            w["stars"] += got
            w["solo_today"] += got
            result.update(ok=True, credited=got, asked=want)
        elif kind == "buy":
            item = op.get("id")
            if isinstance(item, str) and item in ARSENAL and item not in w["unlocked"] and w["stars"] >= ARSENAL[item]:
                w["stars"] += UNLOCK_BONUS.get(item, 0) - ARSENAL[item]
                w["unlocked"].append(item)
                result.update(ok=True, id=item)
        elif kind == "crates":
            count = op.get("count")
            if type(count) is int and 1 <= count <= PACK_SIZE and w["stars"] >= crates_cost(count):
                w["stars"] -= crates_cost(count)
                result.update(ok=True, count=count, cost=crates_cost(count))
        elif kind == "admin":
            if "stars" in op:
                w["stars"] = clean_stars(op.get("stars"))
            if isinstance(op.get("unlocked"), list):
                w["unlocked"] = clean_unlocked(op.get("unlocked"))
            result.update(ok=True, stars=w["stars"])
        if result["ok"]:
            self.save(db, aid, w)
        return w, result
