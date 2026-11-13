"""Finding public-domain and freely licensed sheet music on IMSLP (the Petrucci Music Library).

Search only returns names and file lists. Nothing is downloaded until a person picks a file, after accepting
IMSLP's disclaimer in the app; then the file goes through the normal reading pipeline. Ported from the original
app's search.py.

Composer search uses IMSLP's own search by default. With `imslp_people_index` on, the full list of IMSLP's people
(about 60,000 names, fetched once and cached for 30 days) gives spelling-tolerant matching ("Tarega" finds Tárrega).
Fetching that list means accepting IMSLP's disclaimer as the site's operator, so it's the operator's choice.

Each place to search is a `Source`; another library would implement the same methods.
"""

import abc
import concurrent.futures
import json
import os
import re
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
from collections.abc import Callable
from pathlib import Path

from ..accounts import _ssl_context

USER_AGENT = "Rosette/0.9 (classical guitar practice app)"
SCORE_EXTS = {".pdf": "PDF", ".mxl": "MusicXML", ".musicxml": "MusicXML", ".xml": "MusicXML"}
MAX_DOWNLOAD = 60 << 20


class SourceError(Exception):
    """A problem to show the person (the site didn't answer, the file isn't there...)."""


def fold(text: str | None) -> str:
    """Lower case, no accents, no punctuation: 'Tárrega, Francisco' -> 'tarrega francisco'."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", text).split())


def words_match(query: str, text: str) -> bool:
    """Every query word starts some word of the text; catalogue numbers must follow Op./No. exactly."""
    have, want = fold(text).split(), fold(query).split()
    for i, w in enumerate(want):
        if not w.isdigit():
            ok = any(h.startswith(w) for h in have)
        elif i and want[i - 1] in ("op", "opus", "no", "nr", "bwv", "woo", "hob"):
            ok = any(have[j] == w and have[j - 1].startswith(want[i - 1]) for j in range(1, len(have)))
        else:
            ok = w in have
        if not ok:
            return False
    return True


# ---------- spelling-tolerant matching ----------
# Rough sound rules for the European spellings composer names use: "Tarega", "Albenis", "Vila-Lobos".
SOUND_RULES = [
    (r"ph", "f"),
    (r"qu", "k"),
    (r"gu(?=[ei])", "g"),
    (r"c(?=[eiy])", "s"),
    (r"ch", "k"),
    (r"[ckq]", "k"),
    (r"z", "s"),
    (r"[vw]", "b"),
    (r"ll", "y"),
    (r"[yj]", "i"),
    (r"x", "ks"),
    (r"h", ""),
]


def sound_key(word: str) -> str:
    for pattern, repl in SOUND_RULES:
        word = re.sub(pattern, repl, word)
    return re.sub(r"(.)\1+", r"\1", word)  # double letters sound single


def typo_allowance(word: str) -> int:
    """How many typing mistakes a word may have: none in short words, more in long ones."""
    return 0 if len(word) < 4 or word.isdigit() else 1 if len(word) < 6 else 2


def edits(a: str, b: str, limit: int) -> int:
    """Typing mistakes between a and b (added, dropped, changed or swapped letters); limit+1 if over."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    before, prev = None, list(range(len(b) + 1))
    for i in range(1, len(a) + 1):
        cur = [i] + [0] * len(b)
        for j in range(1, len(b) + 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] != b[j - 1]))
            if before and i > 1 and j > 1 and a[i - 1] == b[j - 2] and a[i - 2] == b[j - 1]:
                cur[j] = min(cur[j], before[j - 2] + 1)
        if min(cur) > limit:
            return limit + 1
        before, prev = prev, cur
    return prev[-1]


def word_cost(want: str, want_key: str, have: str, have_key: str) -> int | None:
    """0 = same or the start of it, 1 = sounds alike, 1–2 = typing mistakes, None = no match."""
    if have.startswith(want):
        return 0
    if want_key and (have_key == want_key or (len(want_key) >= 4 and have_key.startswith(want_key))):
        return 1
    limit = typo_allowance(want)
    if not limit:
        return None
    d = edits(want, have, limit)
    if d > limit and len(want) >= 5 and len(have) > len(want):
        d = edits(want, have[: len(want)], limit)  # a typo in a name still being typed
    return d if d <= limit else None


# The same kind of piece in different languages: "waltz" also finds "Vals" and "Valse".
TITLE_SYNONYMS = [
    ("waltz", "vals", "valse", "walzer", "valzer"), ("study", "etude", "estudio", "studio", "etuden"),
    ("prelude", "preludio", "praeludium", "preludium"), ("dance", "danza", "danse", "tanz"),
    ("romance", "romanza", "romanze"), ("serenade", "serenata", "standchen"),
    ("lullaby", "berceuse", "wiegenlied", "nana"),
    ("variations", "variaciones", "variazioni", "variationen"), ("fantasy", "fantasia", "fantaisie", "fantasie"),
    ("minuet", "minueto", "menuet", "menuett", "minuetto"), ("march", "marcha", "marcia", "marche", "marsch"),
    ("song", "cancion", "canzone", "chanson", "lied"), ("sonatina", "sonatine"), ("caprice", "capricho", "capriccio"),
]  # fmt: skip
SYNONYMS = {w: set(g) for g in TITLE_SYNONYMS for w in g}


def title_matches(query: str, title: str) -> bool:
    """Like words_match, but each word may also be a translation or have a typo or two."""
    if words_match(query, title):
        return True
    have = fold(title).split()
    keys = [sound_key(h) for h in have]
    for w in fold(query).split():
        if w.isdigit():
            if w not in have:
                return False
            continue
        options = SYNONYMS.get(w, {w})
        if not any(
            word_cost(o, sound_key(o), h, k) is not None for o in options for h, k in zip(have, keys, strict=True)
        ):
            return False
    return True


# ---------- IMSLP's page format ----------
def split_work_title(t: str) -> tuple[str, str]:
    """'Lágrima (Tárrega, Francisco)' -> ('Lágrima', 'Tárrega, Francisco')"""
    m = re.match(r"^(.*)\s+\(([^()]*)\)\s*$", t)
    return (m.group(1), m.group(2)) if m else (t, "")


def display_name(sort_name: str) -> str:
    """'Tárrega, Francisco' -> 'Francisco Tárrega'"""
    if "," in sort_name:
        last, first = sort_name.split(",", 1)
        return (first.strip() + " " + last.strip()).strip()
    return sort_name


def norm_file(name: str) -> str:
    return name.replace("_", " ").strip().lower()


def scan_rank(scan: str | None) -> int:
    s = (scan or "").lower()
    return 0 if "typeset" in s else 1 if "normal" in s else 3 if "manuscript" in s else 2


def parse_meta(text: str) -> dict[str, str]:
    out = {}
    for key in ("Key", "Year/Date of Composition", "Instrumentation"):
        m = re.search(r"^\|\s*" + re.escape(key) + r"\s*=\s*(.*)$", text, re.M)
        if m and m.group(1).strip():
            v = re.sub(r"\{\{[^|}]*\|([^}]*)\}\}", r"\1", m.group(1))  # {{Key|E}} -> E
            out[key] = re.sub(r"\[\[|\]\]|\{\{|\}\}|<[^>]+>", "", v).strip()[:120]
    return out


def clean_wiki(v: str | None) -> str:
    v = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", v or "")
    v = re.sub(r"\{\{[^}]*\}\}", "", v)
    v = re.sub(r"<[^>]+>", "", v)
    return " ".join(v.split())[:160]


def parse_files(text: str) -> list[dict]:
    """Score files listed on a work page, with their edition notes."""
    out = []
    section = ""
    files_at = text.find("*****FILES*****")
    for m in re.finditer(r"(^=+([^=\n]+)=+\s*$)|(\{\{#fte:imslpfile(.*?)\n\}\})", text, re.M | re.S):
        if m.start() < files_at:
            continue
        if m.group(1):
            section = m.group(2).strip()
            continue
        fields = dict(re.findall(r"^\|([^=\n]+?)\s*=\s*(.*)$", m.group(4), re.M))
        common = {
            "edition": clean_wiki(fields.get("Publisher Information") or fields.get("Editor") or ""),
            "scan": clean_wiki(fields.get("Image Type", "")), "license": clean_wiki(fields.get("Copyright", "")),
            "section": clean_wiki(section), "guitar": "guitar" in section.lower() or not section,
        }  # fmt: skip
        for k, v in fields.items():
            n = re.match(r"File Name (\d+)$", k.strip())
            if n and v.strip():
                desc = clean_wiki(fields.get(f"File Description {n.group(1)}", ""))
                out.append(dict(common, name=v.strip(), description=desc))
    return out


# ---------- sources ----------
Fetch = Callable[[str, dict, int], bytes]


def http_get(url: str, headers: dict, timeout: int) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, **headers})
    with urllib.request.urlopen(req, timeout=timeout, context=_ssl_context()) as r:
        return r.read(MAX_DOWNLOAD + 1)


class Source(abc.ABC):
    id = ""
    name = ""
    terms_url = ""

    @abc.abstractmethod
    def find_composers(self, query: str, limit: int = 8) -> list[dict]:
        """-> [{id, name, works, guitar, fuzzy}] best first"""

    @abc.abstractmethod
    def composer_works(self, composer_id: str, guitar_only: bool = True, title_filter: str = "") -> list[dict]:
        """-> [{id, title, composer, guitar}]"""

    @abc.abstractmethod
    def find_works(self, title: str, guitar_only: bool = True, limit: int = 40) -> list[dict]:
        """-> [{id, title, composer, guitar}]"""

    @abc.abstractmethod
    def work_files(self, work_id: str) -> dict:
        """-> {work: {...}, files: [{id, name, kind, size, description, edition, scan, license, url}], source}"""

    @abc.abstractmethod
    def download(self, work_id: str, file_id: str) -> tuple[str, bytes, dict]:
        """-> (file name, bytes, work listing). Only called after the person accepted the source's terms."""


class Imslp(Source):
    id = "imslp"
    name = "IMSLP · Petrucci Music Library"
    terms_url = "https://imslp.org/wiki/IMSLP:General_disclaimer"
    API = "https://imslp.org/api.php"
    GUITAR_CATS = ("Category:Scores featuring the guitar", "Category:Scores featuring the guitar (arr)")
    # big names of the guitar repertoire get a nudge up when names match equally well
    GUITAR_NAMES = (
        "Tárrega, Francisco",
        "Sor, Fernando",
        "Giuliani, Mauro",
        "Carcassi, Matteo",
        "Carulli, Ferdinando",
        "Aguado, Dionisio",
        "Coste, Napoléon",
        "Mertz, Johann Kaspar",
        "Barrios Mangoré, Agustín",
        "Llobet, Miguel",
        "Regondi, Giulio",
        "Legnani, Luigi",
        "Molino, Francesco",
        "Diabelli, Anton",
        "Dowland, John",
        "Milán, Luis de",
        "Sanz, Gaspar",
        "Visée, Robert de",
        "Weiss, Silvius Leopold",
        "Pujol, Emilio",
        "Albéniz, Isaac",
        "Granados, Enrique",
        "Paganini, Niccolò",
        "Zani de Ferranti, Marco Aurelio",
        "Ponce, Manuel",
        "Villa-Lobos, Heitor",
        "Bach, Johann Sebastian",
        "Narváez, Luis de",
        "Mudarra, Alonso",
        "Corbetta, Francesco",
        "Fossa, François de",
        "Huerta, Trinitario",
        "Cano, Antonio",
        "Arcas, Julián",
    )
    GUITAR_COMPOSERS = {fold(n) for n in GUITAR_NAMES}

    def __init__(self, cache_dir: Path, people_index: bool = False, fetch: Fetch = http_get):
        self.cache_dir = Path(cache_dir)
        self.people_path = self.cache_dir / "imslp-people.json"
        self.people_index = people_index
        self.fetch = fetch
        self.people: list[tuple[str, str]] | None = None  # [(folded, name)]
        self.people_lock = threading.Lock()
        self.word_index: tuple | None = None
        self.memo: dict[str, tuple[float, dict]] = {}
        self.memo_lock = threading.Lock()

    def _get(self, url: str, timeout: int = 20, headers: dict | None = None) -> bytes:
        try:
            return self.fetch(url, headers or {}, timeout)
        except Exception as e:
            raise SourceError(f"IMSLP didn't answer ({e.__class__.__name__}). Try again in a moment.") from None

    def api(self, **params) -> dict:
        params["format"] = "json"
        key = json.dumps(params, sort_keys=True)
        with self.memo_lock:
            hit = self.memo.get(key)
            if hit and hit[0] > time.time():
                return hit[1]
        try:
            data = json.loads(self._get(self.API + "?" + urllib.parse.urlencode(params)))
        except ValueError:
            raise SourceError("IMSLP sent something unexpected. Try again in a moment.") from None
        with self.memo_lock:
            if len(self.memo) > 2000:
                self.memo.clear()
            self.memo[key] = (time.time() + 3600, data)
        return data

    # ---------- composers ----------
    def load_people(self) -> None:
        """Every person IMSLP knows, cached for 30 days. Only when the operator turned the index on."""
        if not self.people_index:
            return
        with self.people_lock:
            if self.people is not None:
                return
            try:
                if time.time() - self.people_path.stat().st_mtime < 30 * 86400:
                    self.people = [(fold(n), n) for n in json.loads(self.people_path.read_text())]
                    return
            except (OSError, ValueError):
                pass
        names: list[str] = []
        start = 0
        while start < 200_000:
            url = ("https://imslp.org/imslpscripts/API.ISCR.php?account=worklist/disclaimer=accepted/"
                   f"sort=id/type=1/start={start}/retformat=json")  # fmt: skip
            try:
                d = json.loads(self._get(url, timeout=40))
            except (SourceError, ValueError):
                return  # next time; search uses IMSLP's own search meanwhile
            names += [v["id"][len("Category:"):] for k, v in d.items()
                      if k.isdigit() and str(v.get("id", "")).startswith("Category:")]  # fmt: skip
            if not (d.get("metadata") or {}).get("moreresultsavailable"):
                break
            start += 1000
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.people_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(names))
        os.replace(tmp, self.people_path)
        with self.people_lock:
            self.people = [(fold(n), n) for n in names]

    def _words(self) -> dict:
        people = self.people
        if self.word_index is None or self.word_index[0] is not people:
            index: dict[str, tuple[str, list[int]]] = {}
            for i, (folded, _) in enumerate(people or []):
                have = folded.split()
                for h in set(have + [a + b for a, b in zip(have, have[1:], strict=False)]):
                    index.setdefault(h, (sound_key(h), []))[1].append(i)
            self.word_index = (people, index)
        return self.word_index[1]

    def _fuzzy_people(self, words: list[str]) -> dict[int, int]:
        """{index in people: total cost} for names where every word matches, allowing typos and sound-alikes."""
        index, total = self._words(), None
        for w in words:
            wk, costs = sound_key(w), {}
            for h, (hk, ids) in index.items():
                c = word_cost(w, wk, h, hk)
                if c is not None:
                    for i in ids:
                        if c < costs.get(i, 9):
                            costs[i] = c
            total = costs if total is None else {i: total[i] + c for i, c in costs.items() if i in total}
            if not total:
                return {}
        return total or {}

    def find_composers(self, query: str, limit: int = 8) -> list[dict]:
        q = fold(query)
        if not q:
            return []
        fuzzy: set[str] = set()
        if self.people is not None:
            words = q.split()
            hits = []
            joined_q = q.replace(" ", "")
            for folded, name in self.people:
                have = folded.split()
                have += [a + b for a, b in zip(have, have[1:], strict=False)]  # "Villa-Lobos" typed "villalobos"
                if all(any(h.startswith(w) for h in have) for w in words):
                    surname = fold(name.split(",")[0])
                    exact = surname.replace(" ", "") == joined_q or folded == q
                    score = (0 if exact else 1 if any(h == w for w in words for h in have) else 2, 0,
                             0 if folded in self.GUITAR_COMPOSERS else 1, len(name))  # fmt: skip
                    hits.append((score, name))
            if not any(s[0] < 2 for s, _ in hits):
                # no name has a word exactly as typed: allow for misspellings and similar-sounding names
                seen = {n for _, n in hits}
                for i, cost in self._fuzzy_people(words).items():
                    folded, name = self.people[i]
                    if name not in seen:
                        hits.append(((3, cost, 0 if folded in self.GUITAR_COMPOSERS else 1, len(name)), name))
                        fuzzy.add(name)
            hits.sort()
            names = [n for _, n in hits[:40]]
        else:
            # Without the full list: the guitar composers Rosette knows (accents and small typos allowed, since
            # IMSLP's own name search needs the exact accents), then IMSLP's name search.
            words = q.split()
            known = []
            for name in self.GUITAR_NAMES:
                have = fold(name).split()
                have += [a + b for a, b in zip(have, have[1:], strict=False)]
                costs = []
                for w in words:
                    found = [c for h in have if (c := word_cost(w, sound_key(w), h, sound_key(h))) is not None]
                    costs.append(min(found) if found else None)
                if all(c is not None for c in costs):
                    known.append((sum(c for c in costs if c is not None), name))
            known.sort()
            fuzzy = {n for c, n in known if c > 0}
            res = self.api(action="opensearch", search="Category:" + query, limit=20)
            names = [n for _, n in known] + [t[len("Category:") :] for t in res[1] if t.startswith("Category:")]
            names = list(dict.fromkeys(names))
        if not names:
            return []
        # how many works each has, so the real composer beats a namesake editor
        counts: dict[str, int] = {}
        for i in range(0, len(names), 50):
            d = self.api(
                action="query", prop="categoryinfo", titles="|".join("Category:" + n for n in names[i : i + 50])
            )
            for p in d.get("query", {}).get("pages", {}).values():
                counts[p["title"][len("Category:") :]] = (p.get("categoryinfo") or {}).get("pages", 0)
        out = [{"id": n, "name": display_name(n), "sortName": n, "works": counts.get(n, 0),
                "guitar": fold(n) in self.GUITAR_COMPOSERS, "fuzzy": n in fuzzy}
               for n in names if counts.get(n, 0) > 0]  # fmt: skip
        rank = {n: i for i, n in enumerate(names)}
        out.sort(key=lambda c: (rank[c["id"]] // 8, -c["works"]))  # name quality first, then size
        return out[:limit]

    # ---------- works ----------
    def _guitar_flags(self, titles: list[str]) -> dict[str, bool]:
        """{title: listed by IMSLP as music featuring the guitar?}"""
        flags = dict.fromkeys(titles, False)
        chunks = [titles[i : i + 50] for i in range(0, len(titles), 50)]

        def one(chunk):
            d = self.api(action="query", prop="categories", titles="|".join(chunk),
                         clcategories="|".join(self.GUITAR_CATS), cllimit="max")  # fmt: skip
            return [(p["title"], bool(p.get("categories"))) for p in d.get("query", {}).get("pages", {}).values()]

        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            for res in pool.map(one, chunks):
                for t, g in res:
                    flags[t] = g
        return flags

    def _works(self, titles: list[str], guitar_only: bool) -> list[dict]:
        flags = self._guitar_flags(titles) if titles else {}
        out = []
        for t in titles:
            if guitar_only and not flags.get(t):
                continue
            title, comp = split_work_title(t)
            out.append({"id": t, "title": title, "composer": display_name(comp), "guitar": flags.get(t, False)})
        return out

    def composer_works(self, composer_id: str, guitar_only: bool = True, title_filter: str = "") -> list[dict]:
        titles: list[str] = []
        cont: dict = {}
        while len(titles) < 3000:
            d = self.api(action="query", list="categorymembers", cmtitle="Category:" + composer_id,
                         cmnamespace=0, cmlimit=500, **cont)  # fmt: skip
            titles += [m["title"] for m in d.get("query", {}).get("categorymembers", [])]
            nxt = (d.get("query-continue") or {}).get("categorymembers") or d.get("continue")
            if not nxt:
                break
            cont = {k: v for k, v in nxt.items() if k != "continue"}
        if title_filter:
            exact = [t for t in titles if words_match(title_filter, split_work_title(t)[0])]
            titles = exact or [t for t in titles if title_matches(title_filter, split_work_title(t)[0])]
        works = self._works(titles, guitar_only)
        works.sort(key=lambda w: fold(w["title"]))
        return works

    def find_works(self, title: str, guitar_only: bool = True, limit: int = 40) -> list[dict]:
        d = self.api(action="query", list="search", srsearch=title, srwhat="text", srnamespace=0, srlimit=50)
        titles = [r["title"] for r in d.get("query", {}).get("search", [])]
        if not titles:  # IMSLP's search minds accents; title search is a little looser
            d = self.api(action="query", list="search", srsearch=title, srwhat="title", srnamespace=0, srlimit=50)
            titles = [r["title"] for r in d.get("query", {}).get("search", [])]
        titles = [t for t in titles if "(" in t]  # work pages look like "Title (Surname, First)"
        return self._works(titles, guitar_only)[:limit]

    # ---------- one work's files ----------
    def work_files(self, work_id: str) -> dict:
        d = self.api(action="query", titles=work_id, prop="revisions", rvprop="content")
        pages = list(d.get("query", {}).get("pages", {}).values())
        if not pages or "revisions" not in pages[0]:
            raise SourceError("That piece wasn't found on IMSLP.")
        text = pages[0]["revisions"][0].get("*", "")
        g = self.api(action="query", titles=work_id, generator="images", gimlimit="max", prop="imageinfo",
                     iiprop="url|size|mime")  # fmt: skip
        urls = {}
        for p in g.get("query", {}).get("pages", {}).values():
            ii = (p.get("imageinfo") or [{}])[0]
            name = p["title"][len("File:") :]
            urls[norm_file(name)] = {"name": name, "url": ii.get("url"), "size": ii.get("size")}
        files = []
        for f in parse_files(text):
            u = urls.get(norm_file(f["name"]))
            ext = os.path.splitext(f["name"])[1].lower()
            if not u or ext not in SCORE_EXTS:
                continue
            url = u["url"] or ""
            words = fold(f["description"] + " " + f["name"])
            files.append(dict(f, id=u["name"], name=u["name"], kind=SCORE_EXTS[ext], size=u["size"],
                              url=("https:" + url) if url.startswith("//") else url,
                              tablature="tab" in words.split() or "tablature" in words))  # fmt: skip
        # easiest to read first: MusicXML, then typeset, then clean scans; tablature and manuscripts last
        files.sort(key=lambda f: (0 if f["kind"] == "MusicXML" else 1, 1 if f["tablature"] else 0,
                                  scan_rank(f["scan"]), 0 if f["guitar"] else 1))  # fmt: skip
        title, comp = split_work_title(work_id)
        meta = parse_meta(text)
        return {
            "work": {"id": work_id, "title": title, "composer": display_name(comp), "key": meta.get("Key"),
                     "year": meta.get("Year/Date of Composition"), "instrumentation": meta.get("Instrumentation"),
                     "page": "https://imslp.org/wiki/" + urllib.parse.quote(work_id.replace(" ", "_"))},
            "files": files,
            "source": {"id": self.id, "name": self.name, "terms": self.terms_url},
        }  # fmt: skip

    def download(self, work_id: str, file_id: str) -> tuple[str, bytes, dict]:
        listing = self.work_files(work_id)
        f = next((x for x in listing["files"] if x["id"] == file_id), None)
        if not f or not f["url"].startswith("https://imslp.org/"):
            raise SourceError("That file isn't on this piece's IMSLP page.")
        # the person accepted IMSLP's disclaimer in the app; this cookie tells IMSLP so
        data = self._get(f["url"], timeout=60, headers={"Cookie": "imslpdisclaimeraccepted=yes"})
        if len(data) > MAX_DOWNLOAD:
            raise SourceError("That file is over 60 MB.")
        looks_ok = data[:4] == b"%PDF" or data[:2] == b"PK" or data.lstrip()[:5] in (b"<?xml", b"<scor")
        if not looks_ok:
            raise SourceError(
                "IMSLP asked for a check in the browser before this download. Open the piece on IMSLP, download "
                "the file there, then add it to your library with “Add music”."
            )
        return f["name"], data, listing


def open_sources(data_dir: Path, people_index: bool) -> dict[str, Source]:
    imslp = Imslp(Path(data_dir) / "cache", people_index=people_index)
    if people_index:
        threading.Thread(target=imslp.load_people, daemon=True).start()
    return {imslp.id: imslp}
