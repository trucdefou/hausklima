"""Backups of hausklima on an external disk, with restic, which does not repeat what did not change.

They have no password, so what gives access to something from outside is left out: .env, the Telegram token and the
key of the sessions. All of it can be created again.

The disk is only mounted while it is being used. The dashboard and this service talk through files in data/:
backup.json (settings) and backup_request (make one now), written by the dashboard, and backup_status.json.

  backup.py                        waits and makes the backups when they are due
  backup.py list                   shows the backups of the disk
  backup.py restore [snapshot]     extracts one, the last by default, into /restored
"""
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
from contextlib import contextmanager
from datetime import datetime, timedelta

from schedule import latest_slot, next_slot, read_settings

PROJECT = os.environ.get("PROJECT_DIR", "/project")
DATA = os.environ.get("DATA_DIR", "/data")
LABEL = os.environ.get("BACKUP_DISK", "")
FOLDER = os.environ.get("BACKUP_FOLDER", "hausklima/backup").strip("/")
DEVICES = "/hostdev/disk/by-label"
DISK, STAGE, RESTORED = "/disk", "/stage", "/restored"
REPOSITORY = os.path.join(DISK, FOLDER, "restic")
STATUS = os.path.join(DATA, "backup_status.json")
REQUEST = os.path.join(DATA, "backup_request")
DATABASES = ("climate.db", "auth.db")
# Secrets, older copies and what this service writes
SKIPPED = (".session_key", ".clave_sesion", "telegram.json", "backups", "respaldos", "backup_status.json", "backup_request", "*.tmp") + tuple(
    name + suffix for name in DATABASES for suffix in ("", "-wal", "-shm", "-journal"))
HOST = "hausklima"
RETRY = timedelta(hours=1)
POLL_SECONDS = 5


class BackupError(Exception):
    """reason: disk_missing, mount_failed, disk_full or failed; the dashboard translates it."""

    def __init__(self, reason, detail=""):
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason


def now():
    return datetime.now().replace(microsecond=0)


def read_status():
    try:
        with open(STATUS, encoding="utf-8") as f:
            status = json.load(f)
        return status if isinstance(status, dict) else {}
    except (OSError, ValueError):
        return {}


def write_status(status):
    with open(STATUS + ".tmp", "w", encoding="utf-8") as f:
        json.dump(status, f, indent=2)
    os.chmod(STATUS + ".tmp", 0o644)
    os.replace(STATUS + ".tmp", STATUS)


def run(*command):
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        detail = (result.stderr or result.stdout).strip()[-500:]
        raise BackupError("disk_full" if "no space left" in detail.lower() else "failed", detail)
    return result.stdout


def restic(*args):
    return run("restic", "--no-cache", "--insecure-no-password", "-r", REPOSITORY, *args)


@contextmanager
def mounted_disk():
    """If the disk is already mounted in the system it stays so: this mount only exists inside the container."""
    device = os.path.join(DEVICES, LABEL)
    if not LABEL or not os.path.exists(device):
        raise BackupError("disk_missing", LABEL)
    os.makedirs(DISK, exist_ok=True)
    try:
        run("mount", "-o", "noatime", os.path.realpath(device), DISK)
    except BackupError as e:
        raise BackupError("mount_failed", str(e)) from None
    try:
        if not os.path.ismount(DISK):   # never write to the card of the Raspberry Pi by mistake
            raise BackupError("mount_failed")
        yield
        os.sync()
    finally:
        run("umount", DISK)


def copy_database(name, target):
    source = sqlite3.connect(f"file:{os.path.join(DATA, name)}?mode=ro", uri=True, timeout=30)
    copy = sqlite3.connect(target)
    try:
        source.backup(copy)
        if copy.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise BackupError("failed", f"{name} is damaged")
    finally:
        copy.close()
        source.close()


def copy_file(source, target):
    """With its owner, so that the dashboard can write the files once they are restored."""
    shutil.copy2(source, target)
    keep_owner(source, target)


def keep_owner(source, target):
    owner = os.stat(source)
    os.chown(target, owner.st_uid, owner.st_gid)


def copy_tree(source, target, *skipped):
    if os.path.isdir(source):
        shutil.copytree(source, target, ignore=shutil.ignore_patterns(*skipped), copy_function=copy_file)
        for folder, _, _ in os.walk(target):
            keep_owner(os.path.join(source, os.path.relpath(folder, target)), folder)


def stage():
    """Consistent copy of what can't be created again, with the same layout as the project."""
    shutil.rmtree(STAGE, ignore_errors=True)
    os.makedirs(STAGE, mode=0o700)
    root = os.path.join(STAGE, "hausklima")
    for folder in ("", "zigbee2mqtt"):   # restoring them must not change those of the project
        source, target = os.path.join(PROJECT, folder), os.path.join(root, folder)
        if os.path.isdir(source):
            os.mkdir(target)
            shutil.copystat(source, target)
            keep_owner(source, target)
    copy_tree(DATA, os.path.join(root, "data"), *SKIPPED)
    for name in DATABASES:
        if os.path.exists(os.path.join(DATA, name)):
            target = os.path.join(root, "data", name)
            copy_database(name, target)
            shutil.copystat(os.path.join(DATA, name), target)
            keep_owner(os.path.join(DATA, name), target)
    copy_tree(os.path.join(PROJECT, "zigbee2mqtt/data"), os.path.join(root, "zigbee2mqtt/data"), "log")


def make_backup():
    try:
        stage()
        with mounted_disk():
            if not os.path.exists(os.path.join(REPOSITORY, "config")):
                os.makedirs(REPOSITORY, exist_ok=True)
                restic("init")
            restic("unlock", "--remove-all")   # left by a power cut: nothing else uses this repository
            os.chdir(STAGE)
            restic("backup", "--host", HOST, "hausklima")
            restic("forget", "--host", HOST, "--group-by", "host", "--keep-within", "30d", "--keep-monthly", "unlimited", "--prune")
            restic("check", "--read-data")
            copies = json.loads(restic("snapshots", "--json"))
            size = json.loads(restic("stats", "--mode", "raw-data", "--json"))["total_size"]
        return {"copies": len(copies), "size_bytes": size}
    finally:
        os.chdir("/")
        shutil.rmtree(STAGE, ignore_errors=True)


def attempt():
    started = now().isoformat()
    write_status({**read_status(), "state": "running", "started": started})
    print("Backup started", flush=True)
    try:
        result = {"state": "ok", "error": None, "last_success": started, **make_backup()}
        print(f"Backup done: {result['copies']} copies, {result['size_bytes']} bytes", flush=True)
    except Exception as e:  # noqa: BLE001  # whatever happens, the dashboard has to know
        result = {"state": "error", "error": getattr(e, "reason", "failed")}
        print(f"Backup failed: {e}", flush=True)
    write_status({**read_status(), **result, "finished": now().isoformat()})


def is_due(settings, status, at):
    if not settings["enabled"]:
        return False
    if not status.get("started"):
        return True
    started = datetime.fromisoformat(status["started"])
    return started < latest_slot(settings, at) or (status.get("state") == "error" and at - started >= RETRY)


def loop():
    status = read_status()
    if status.get("state") == "running":   # stopped halfway
        write_status({**status, "state": "error", "error": "failed"})
    while True:
        settings, status = read_settings(DATA), read_status()
        upcoming = next_slot(settings, now()).isoformat() if settings["enabled"] else None
        if "state" not in status or status.get("next_run") != upcoming:
            status = {"state": "idle", **status, "next_run": upcoming}
            write_status(status)
        requested = os.path.exists(REQUEST)
        if requested or is_due(settings, status, now()):
            attempt()
            if requested:
                os.remove(REQUEST)
        time.sleep(POLL_SECONDS)


def main(args):
    if not args:
        loop()
    elif args == ["list"]:
        with mounted_disk():
            print(restic("snapshots"))
    elif args[0] == "restore" and len(args) <= 2:
        with mounted_disk():
            print(restic("restore", args[1] if len(args) == 2 else "latest", "--target", RESTORED))
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except BackupError as error:
        sys.exit(str(error))
