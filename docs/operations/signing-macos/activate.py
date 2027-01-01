#!/usr/bin/python3
"""Prepare on a copy. Install only by explicit request, with the Mac app closed."""
import argparse
import ctypes
import fcntl
import hashlib
import os
from pathlib import Path
import plistlib
import re
import subprocess as sp
import sys
import tempfile

APP = Path("/Applications/T3 Code.app")
TOOLS = Path.home() / "Library/Application Support/yo-workbench-data/tools"
STATE = TOOLS / "signing"
HOOK = TOOLS / "sign-mac.cjs"
ENTRY = 'module.exports = require("./signing/sign-mac.cjs");\n'
BUNDLE = "com.yuningwu.yoworkbench"
NODE = Path("/opt/homebrew/bin/node")
DEPLOY_LOCK = Path.home() / ".t3-fork/state/deploy.lock"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def executable(app):
    contents = app / "Contents"
    info = contents / "Info.plist"
    require(info.resolve(strict=True) == info, "应用路径包含链接，已停止。")
    meta = plistlib.loads(info.read_bytes())
    name = meta.get("CFBundleExecutable")
    require(meta.get("CFBundleIdentifier") == BUNDLE and name in ("Yo Workbench", "T3 Code", "Closure"),
            "不是预期的 Closure 个人版或兼容旧版本。")
    exe = contents / "MacOS" / name
    require(exe.resolve(strict=True) == exe and exe.is_file() and os.access(exe, os.X_OK),
            "主程序不存在或路径异常。")
    return exe


def running():
    # Includes the embedded server, Electron helpers and legacy executable names.
    prefix = str(APP / "Contents") + "/"
    processes = sp.check_output(["/bin/ps", "-axww", "-o", "comm="], text=True, timeout=10)
    require(processes.strip(), "无法确认运行状态。")
    return any(line.strip().startswith(prefix) for line in processes.splitlines())


def require_closed():
    require(not running(), "应用或其后端仍在运行。请保留当前会话，空闲并正常退出后再安装。")


def verify(app, rule=None, strict=True):
    executable(app)
    cmd = ["/usr/bin/codesign", "--verify", "--deep"]
    if strict:
        cmd.append("--strict")
    if rule:
        cmd.append("-R=" + rule)
    # Never print the local fingerprint in a command or error report.
    require(sp.run([*cmd, app], timeout=60, capture_output=True).returncode == 0,
            "应用签名或指定的本机身份校验失败。")


def local_rule():
    pin_file = STATE / "yo-signing.sha1"
    helper = STATE / "sign-mac.cjs"
    for item in (pin_file, helper):
        require(item.resolve(strict=True) == item and item.is_file() and
                item.stat().st_uid == os.getuid() and not item.stat().st_mode & 0o022,
                "本机签名工具或配置的路径、权限异常。")
    pin = pin_file.read_text().strip()
    require(re.fullmatch("[0-9A-F]{40}", pin), "无效的本机签名身份。")
    identities = sp.check_output(["/usr/bin/security", "find-identity", "-p", "codesigning"],
                                 timeout=10, text=True)
    matches = [line for line in identities.splitlines()
               if pin in line and '"Yo Workbench Local Code Signing"' in line]
    require(len(matches) == 1, "找不到唯一匹配的本机签名身份。")
    if "CSSMERR_TP_NOT_TRUSTED" in matches[0]:
        print("本机自签身份不在系统信任链中。仅校验指定证书，不修改信任设置。")
    elif "CSSMERR" in matches[0]:
        raise ValueError("本机证书状态异常。")
    return f'identifier "{BUNDLE}" and certificate leaf = H"{pin}"'


def check_hook():
    require(not HOOK.is_symlink() and (not HOOK.exists() or HOOK.read_text() == ENTRY),
            "存在其他签名配置，已保留原状。")


def snapshot(app):
    # Bind the prepared copy to all resources, not just Electron's shared executable.
    verify(app, strict=False)
    contents = app / "Contents"
    digest = hashlib.sha256()
    for path in sorted(contents.rglob("*")):
        digest.update(os.fsencode(path.relative_to(contents)) + b"\0")
        digest.update(str(path.lstat().st_mode).encode() + b"\0")
        if path.is_symlink():
            digest.update(os.fsencode(os.readlink(path)) + b"\0")
        elif path.is_file():
            h = hashlib.sha256()
            with path.open("rb") as src:
                for block in iter(lambda: src.read(1024 * 1024), b""):
                    h.update(block)
            digest.update(h.digest())
    return digest.hexdigest()


def clone(source, target):
    # Keep the Finder icon on the outer, installed .app. Only Contents is exchanged.
    target.mkdir()
    sp.run(["/bin/cp", "-cpR", source / "Contents", target / "Contents"], check=True)
    verify(target)


def swap(a, b):
    exchange = ctypes.CDLL(None, use_errno=True).renamex_np
    exchange.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    if exchange(os.fsencode(a), os.fsencode(b), 2) != 0:  # RENAME_SWAP
        raise OSError(ctypes.get_errno(), "原子交换失败。")


def prepare(key, rule, check_only):
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        folder = Path(tmp)
        staged = folder / APP.name
        clone(APP, staged)
        require(snapshot(staged) == key, "应用在复制期间发生变化。")
        if check_only:
            a, b = folder / "A", folder / "B"
            a.mkdir()
            b.mkdir()
            (a / "marker").touch()
            swap(a, b)
            require((b / "marker").exists(), "交换测试失败。")
            swap(a, b)
            require((a / "marker").exists(), "回退测试失败。")
            print("预检通过：副本严格校验、交换和回退正常。未调用私钥。")
            return
        cached = STATE / ("prepared-" + key + ".app")
        if not cached.exists():
            print("只签署副本。若出现授权请求，请在 Mac 上确认是 codesign 使用"
                  " Yo Workbench Local Code Signing。", flush=True)
            sp.run([NODE, STATE / "sign-mac.cjs", staged], check=True, timeout=1880,
                   env={"HOME": str(Path.home()), "PATH": "/usr/bin:/bin"})
            verify(staged, rule)
            require(snapshot(APP) == key, "原应用已更新，请重新准备。")
            staged.rename(cached)
        verify(cached, rule)
        print("签名副本已验证。未替换应用，未启用构建钩子。")


def install(key, rule):
    require_closed()
    cached = STATE / ("prepared-" + key + ".app")
    require(cached.is_dir(), "没有匹配当前版本的已签副本，请先执行 --prepare。")
    verify(cached, rule)
    with tempfile.TemporaryDirectory(dir=STATE) as temp:
        staged = Path(temp) / APP.name
        clone(cached, staged)
        verify(staged, rule)
        backup = Path(tempfile.mkdtemp(prefix="backup-", dir=STATE))
        candidate = Path(temp) / "signer.tmp"
        candidate.write_text(ENTRY)
        contents = backup / "Contents"
        (staged / "Contents").rename(contents)
        require(snapshot(APP) == key, "原应用已更新，请重新准备。")
        check_hook()
        require_closed()
        print("回退位置：", backup, flush=True)
        swap(APP / "Contents", contents)
        try:
            verify(APP, rule, strict=False)
            check_hook()
            if not HOOK.exists():
                os.link(candidate, HOOK)
        except BaseException:
            swap(APP / "Contents", contents)
            raise
    print("安装通过。请正常打开应用；未改动任何会话数据。")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    flags = parser.add_mutually_exclusive_group()
    flags.add_argument("--check", action="store_true")
    flags.add_argument("--prepare", action="store_true")
    flags.add_argument("--install", action="store_true")
    args = parser.parse_args()
    os.umask(0o077)
    require(sys.platform == "darwin" and os.getuid() != 0, "请使用普通 Mac 用户运行。")
    require(not os.environ.get("CI") and
            os.environ.get("T3CODE_DESKTOP_UNTRUSTED_BUNDLE", "false").lower() == "false",
            "仅允许在受信任的本机环境中运行。")
    require(STATE.resolve(strict=True) == STATE and STATE.stat().st_uid == os.getuid()
            and not STATE.stat().st_mode & 0o077, "签名工作目录必须为本用户私有。")
    require(os.access(APP, os.W_OK) and APP.stat().st_dev == STATE.stat().st_dev,
            "无法在同一卷上交换应用。")
    with (STATE / "install.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        check_hook()
        if args.install:
            with DEPLOY_LOCK.open("r") as deploy:
                fcntl.flock(deploy, fcntl.LOCK_EX | fcntl.LOCK_NB)
                require_closed()
                install(snapshot(APP), local_rule())
        else:
            print("主程序：", executable(APP).name, "运行中，" if running() else "未运行，",
                  "只处理副本。", flush=True)
            prepare(snapshot(APP), local_rule(), not args.prepare)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, sp.SubprocessError, plistlib.InvalidFileException) as err:
        print("未完成：", err, file=sys.stderr)
        sys.exit(1)
