"""Blob storage: named byte strings ("objects"), like S3.

Keys are paths such as "users/<user id>/pieces/<piece id>/score.mxl". They never come from user input
directly; the API builds them from ids it created.
"""

import os
import re
from abc import ABC, abstractmethod
from pathlib import Path

from ..config import Settings

_KEY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]*(/[A-Za-z0-9][A-Za-z0-9._\-]*)*$")


class BlobNotFound(KeyError):
    pass


def check_key(key: str) -> str:
    """Refuse keys that could escape the store ('..', absolute paths, odd characters)."""
    if not _KEY.match(key) or ".." in key.split("/"):
        raise ValueError(f"Invalid blob key: {key!r}")
    return key


class BlobStore(ABC):
    @abstractmethod
    def put(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None: ...

    @abstractmethod
    def get(self, key: str) -> bytes:
        """-> the bytes, or raise BlobNotFound."""

    @abstractmethod
    def exists(self, key: str) -> bool: ...

    @abstractmethod
    def delete(self, key: str) -> None:
        """Remove the object (no error if it's already gone)."""

    @abstractmethod
    def delete_prefix(self, prefix: str) -> int:
        """Remove every object under a prefix (e.g. a whole piece). -> how many."""

    def healthy(self) -> bool:
        return True


class LocalBlobStore(BlobStore):
    """Objects as files under one folder. Writes go to a temporary file first, then are renamed into place,
    so a crash never leaves half a file."""

    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        return self.root / check_key(key)

    def put(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_name(path.name + ".tmp")
        tmp.write_bytes(data)
        os.replace(tmp, path)

    def get(self, key: str) -> bytes:
        path = self._path(key)
        if not path.is_file():
            raise BlobNotFound(key)
        return path.read_bytes()

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def delete(self, key: str) -> None:
        self._path(key).unlink(missing_ok=True)

    def delete_prefix(self, prefix: str) -> int:
        folder = self._path(prefix.rstrip("/"))
        if not folder.is_dir():
            return 0
        files = [p for p in folder.rglob("*") if p.is_file()]
        for p in files:
            p.unlink()
        for d in sorted((p for p in folder.rglob("*") if p.is_dir()), reverse=True):
            d.rmdir()
        folder.rmdir()
        return len(files)

    def healthy(self) -> bool:
        return self.root.is_dir() and os.access(self.root, os.W_OK)


def open_blob_store(settings: Settings) -> BlobStore:
    if settings.blob_backend == "local":
        return LocalBlobStore(settings.data_dir / "blobs")
    if settings.blob_backend == "s3":
        # Planned for hosting: S3-compatible storage (AWS S3, Cloudflare R2, Backblaze B2; MinIO locally)
        raise NotImplementedError("The S3 blob store isn't written yet; use ROSETTE_BLOB_BACKEND=local")
    raise ValueError(f"Unknown blob backend: {settings.blob_backend!r}")
