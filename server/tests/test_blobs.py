import pytest

from rosette.storage import BlobNotFound, LocalBlobStore


def test_put_get_delete(tmp_path):
    s = LocalBlobStore(tmp_path)
    s.put("users/u1/pieces/p1/score.mxl", b"abc")
    assert s.exists("users/u1/pieces/p1/score.mxl")
    assert s.get("users/u1/pieces/p1/score.mxl") == b"abc"
    s.put("users/u1/pieces/p1/original.pdf", b"pdf")
    assert s.delete_prefix("users/u1/pieces/p1") == 2
    assert not s.exists("users/u1/pieces/p1/score.mxl")
    with pytest.raises(BlobNotFound):
        s.get("users/u1/pieces/p1/score.mxl")


@pytest.mark.parametrize("key", ["../x", "a/../../b", "/etc/passwd", "a//b", "", "a/.hidden/..", "a b"])
def test_rejects_unsafe_keys(tmp_path, key):
    with pytest.raises(ValueError):
        LocalBlobStore(tmp_path).put(key, b"x")
