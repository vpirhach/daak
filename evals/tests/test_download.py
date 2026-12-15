import hashlib
import zipfile

import pytest

from daak_evals import download


def make_zip(path, entries):
    with zipfile.ZipFile(path, "w") as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.fixture
def setup(tmp_path, monkeypatch):
    zip_path = tmp_path / "raw" / "minidev.zip"
    zip_path.parent.mkdir()
    dbs = tmp_path / "bird" / "databases"
    monkeypatch.setattr(download, "ZIP_PATH", zip_path)
    monkeypatch.setattr(download, "DATABASES_DIR", dbs)
    return zip_path, dbs, tmp_path


def test_extracts_only_database_files(setup, monkeypatch):
    zip_path, dbs, _ = setup
    digest = make_zip(zip_path, {
        download.ZIP_DB_PREFIX + "toy/toy.sqlite": b"db",
        "minidev/MINIDEV_mysql/BIRD_dev.sql": b"skip me",
    })
    monkeypatch.setattr(download, "ZIP_SHA256", digest)
    download.download_databases()
    assert (dbs / "toy" / "toy.sqlite").read_bytes() == b"db"
    assert not list(dbs.rglob("*.sql"))


def test_rejects_zip_slip(setup, monkeypatch):
    zip_path, _, tmp_path = setup
    digest = make_zip(zip_path, {download.ZIP_DB_PREFIX + "../../../evil.txt": b"pwned"})
    monkeypatch.setattr(download, "ZIP_SHA256", digest)
    with pytest.raises(RuntimeError, match="outside"):
        download.download_databases()
    assert not (tmp_path / "evil.txt").exists()


def test_rejects_wrong_checksum(setup, monkeypatch):
    zip_path, dbs, _ = setup
    make_zip(zip_path, {download.ZIP_DB_PREFIX + "toy/toy.sqlite": b"db"})
    monkeypatch.setattr(download, "ZIP_SHA256", "0" * 64)
    with pytest.raises(RuntimeError, match="Checksum"):
        download.download_databases()
    assert not dbs.exists()
