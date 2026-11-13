"""Where Rosette keeps files (uploads, recognised scores, later recordings).

Files and records are kept apart on purpose:
  * records (pieces, choices, practice log, users) go in the database: see rosette.db
  * files go in a BlobStore: a local folder today, S3-compatible object storage when hosted

The rest of the code only uses the BlobStore interface, so moving to the cloud is a setting, not a rewrite.
"""

from .blobs import BlobNotFound, BlobStore, LocalBlobStore, open_blob_store

__all__ = ["BlobNotFound", "BlobStore", "LocalBlobStore", "open_blob_store"]
