"""Compressed answers: same content, still revalidated, and never for pages with secrets."""
import gzip

GZIP = {"Accept-Encoding": "gzip"}


def test_compressed_content_is_the_same(admin):
    for path in ("/", "/api/config", "/static/vendor/coreui/coreui.min.css"):
        plain, small = admin.get(path), admin.get(path, headers=GZIP)
        assert "Content-Encoding" not in plain.headers
        assert small.headers["Content-Encoding"] == "gzip"
        assert "Accept-Encoding" in small.headers["Vary"]
        assert int(small.headers["Content-Length"]) == len(small.data) < len(plain.data)
        assert gzip.decompress(small.data) == plain.data


def test_unchanged_files_are_not_sent_again(admin):
    etag = admin.get("/", headers=GZIP).headers["ETag"]
    assert admin.get("/", headers={**GZIP, "If-None-Match": etag}).status_code == 304


def test_pages_with_secrets_are_not_compressed(anonymous):
    assert "Content-Encoding" not in anonymous.get("/login", headers=GZIP).headers
