"""YouTube performances for a piece.

Videos are only ever embedded with YouTube's own player; nothing is downloaded. Without an API key people paste a
link (its title comes from YouTube's public oEmbed endpoint). With a key (ROSETTE_YOUTUBE_API_KEY, or
data/youtube-key.txt) search works inside the app; results are cached for a week to save the daily quota.
Ported from the original app's youtube.py.
"""

import html
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from pathlib import Path

from ..accounts import _ssl_context

ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
UA = "Rosette/0.9 (classical guitar practice app)"


class YouTubeError(Exception):
    pass


def video_id(text: str | None) -> str | None:
    """watch?v=, youtu.be/, /shorts/, /embed/, /live/ links, or a bare 11-character id."""
    text = (text or "").strip()
    if ID_RE.match(text):
        return text
    try:
        u = urllib.parse.urlparse(text if "://" in text else "https://" + text)
    except ValueError:
        return None
    host = (u.hostname or "").lower()
    if host.endswith("youtu.be"):
        cand = u.path.strip("/").split("/")[0]
    elif host.endswith("youtube.com") or host.endswith("youtube-nocookie.com"):
        cand = (urllib.parse.parse_qs(u.query).get("v") or [""])[0]
        if not cand:
            m = re.match(r"^/(?:shorts|embed|live|v)/([^/?#]+)", u.path)
            cand = m.group(1) if m else ""
    else:
        return None
    return cand if ID_RE.match(cand) else None


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15, context=_ssl_context()) as r:
        return json.load(r)


def thumb(vid: str) -> str:
    return f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg"


def iso_secs(d: str) -> int | None:
    m = re.match(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$", d or "")
    return int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60 + int(m.group(3) or 0) if m else None


class YouTube:
    def __init__(self, data_dir: Path, api_key: str = "", fetch: Callable[[str], dict] = get_json):
        self.data_dir = Path(data_dir)
        self.cache_path = self.data_dir / "cache" / "youtube-search.json"
        self._key = api_key
        self.fetch = fetch
        self.lock = threading.Lock()

    def key(self) -> str | None:
        if self._key:
            return self._key.strip()
        try:
            return (self.data_dir / "youtube-key.txt").read_text().strip() or None
        except OSError:
            return None

    def info(self, link: str) -> dict:
        vid = video_id(link)
        if not vid:
            raise YouTubeError("That doesn't look like a YouTube link.")
        q = urllib.parse.urlencode({"url": "https://www.youtube.com/watch?v=" + vid, "format": "json"})
        try:
            o = self.fetch("https://www.youtube.com/oembed?" + q)
        except urllib.error.HTTPError as e:
            if e.code in (401, 403):
                raise YouTubeError("The owner of that video doesn't allow it to be played on other sites.") from None
            if e.code == 404:
                raise YouTubeError("That video wasn't found. It may be private or removed.") from None
            raise YouTubeError(f"YouTube didn't answer ({e.code}).") from None
        except Exception as e:
            raise YouTubeError(f"YouTube didn't answer ({e.__class__.__name__}).") from None
        return {
            "id": vid,
            "title": o.get("title", "")[:200],
            "channel": o.get("author_name", "")[:120],
            "thumb": thumb(vid),
        }

    def search(self, query: str) -> list[dict]:
        key = self.key()
        if not key:
            raise YouTubeError("Searching YouTube isn't set up on this server. Paste a link instead.")
        query = " ".join((query or "").split())[:150]
        if not query:
            return []
        with self.lock:
            try:
                cache = json.loads(self.cache_path.read_text())
            except (OSError, ValueError):
                cache = {}
            hit = cache.get(query.lower())
            if hit and hit["t"] > time.time() - 7 * 86400:
                return hit["items"]
        try:
            s = self.fetch(
                "https://www.googleapis.com/youtube/v3/search?"
                + urllib.parse.urlencode(
                    {
                        "part": "snippet",
                        "type": "video",
                        "videoEmbeddable": "true",
                        "maxResults": 10,
                        "q": query,
                        "key": key,
                    }
                )
            )
            ids = [it["id"]["videoId"] for it in s.get("items", []) if it.get("id", {}).get("videoId")]
            details = {}
            if ids:
                v = self.fetch("https://www.googleapis.com/youtube/v3/videos?" + urllib.parse.urlencode({
                    "part": "contentDetails,statistics", "id": ",".join(ids), "key": key}))  # fmt: skip
                details = {it["id"]: it for it in v.get("items", [])}
        except urllib.error.HTTPError as e:
            raise YouTubeError(f"YouTube search failed ({e.code}). The daily quota may be used up.") from None
        except Exception as e:
            raise YouTubeError(f"YouTube didn't answer ({e.__class__.__name__}).") from None
        items = []
        for it in s.get("items", []):
            vid = it.get("id", {}).get("videoId")
            if not vid:
                continue
            sn, d = it.get("snippet", {}), details.get(vid, {})
            items.append({"id": vid, "title": html.unescape(sn.get("title", "")), "channel": sn.get("channelTitle", ""),
                          "thumb": thumb(vid), "duration": iso_secs(d.get("contentDetails", {}).get("duration", "")),
                          "views": int(d.get("statistics", {}).get("viewCount", 0) or 0)})  # fmt: skip
        with self.lock:
            cache[query.lower()] = {"t": time.time(), "items": items}
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.cache_path.with_suffix(".tmp")
            tmp.write_text(json.dumps(cache))
            os.replace(tmp, self.cache_path)
        return items
