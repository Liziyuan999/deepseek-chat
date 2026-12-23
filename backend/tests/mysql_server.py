"""一次性的 MySQL 实例：独立的数据目录、随机端口、仅监听本机。"""

import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path

_CONFIG_TEMPLATE = """[mysqld]
basedir={basedir}
lc-messages-dir={lc_messages_dir}
character-set-server=utf8mb4
collation-server=utf8mb4_0900_ai_ci
default-storage-engine=InnoDB
skip-log-bin
innodb_buffer_pool_size=32M
max_connections=100
port={port}
bind-address=127.0.0.1
"""


def find_mysqld_dir() -> Path:
    """定位 MySQL 的安装目录。可用环境变量 TEST_MYSQL_BASEDIR 指定。"""
    candidates = [
        Path(os.environ["TEST_MYSQL_BASEDIR"]) if os.environ.get("TEST_MYSQL_BASEDIR") else None,
        Path("D:/phpstudy_pro/Extensions/MySQL8.0.12"),
        Path("C:/Program Files/MySQL/MySQL Server 8.0"),
        Path("C:/Program Files/MySQL/MySQL Server 8.4"),
        Path("/usr"),
        Path("/usr/local/mysql"),
    ]
    for candidate in candidates:
        if candidate is None or not candidate.exists():
            continue
        if any(tool_path(candidate, name).exists() for name in ("mysqld",)):
            return candidate
    raise RuntimeError("找不到 MySQL 8.0 的安装目录，请通过环境变量 TEST_MYSQL_BASEDIR 指定")


def tool_path(base_dir: Path, name: str) -> Path:
    """MySQL 命令行工具的路径。Windows 上文件名带 .exe。"""
    for sub in ("bin", "sbin"):
        for filename in (f"{name}.exe", name):
            path = base_dir / sub / filename
            if path.exists():
                return path
    return base_dir / "bin" / name


class EphemeralMySQL:
    def __init__(self, base_dir: Path) -> None:
        self.base = Path(tempfile.mkdtemp(prefix="lzy-mysql-"))
        self.datadir = self.base / "data"
        self.tmpdir = self.base / "tmp"
        self.port = self._free_port()
        self.process: subprocess.Popen[bytes] | None = None
        self.log_path = self.base / "mysqld.log"
        self.basedir = base_dir.resolve().as_posix()
        share = next(
            (p for p in (base_dir / "share", Path("/usr/share/mysql-8.0"), Path("/usr/share/mysql")) if p.exists()),
            base_dir / "share",
        )
        self.lc_messages_dir = share.resolve().as_posix()

    @staticmethod
    def _free_port() -> int:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            return sock.getsockname()[1]

    def _run(self, tool: str, args: list[str], timeout: int) -> subprocess.CompletedProcess[str]:
        command = [str(tool_path(Path(self.basedir), tool)), *args]
        return subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )

    def _cli(self, tool: str, sql_or_args: list[str], timeout: int = 60) -> subprocess.CompletedProcess[str]:
        return self._run(tool, ["-h", "127.0.0.1", "-P", str(self.port), "-u", "root", *sql_or_args], timeout)

    def _read_log(self) -> str:
        try:
            return self.log_path.read_text(encoding="utf-8", errors="replace")[-3000:]
        except OSError:
            return ""

    def start(self) -> None:
        self.datadir.mkdir()
        self.tmpdir.mkdir()
        config = self.base / "my.cnf"
        config.write_text(
            _CONFIG_TEMPLATE.format(
                basedir=self.basedir,
                lc_messages_dir=self.lc_messages_dir,
                port=self.port,
            ),
            encoding="utf-8",
        )

        init = self._run(
            "mysqld",
            [
                f"--defaults-extra-file={config.resolve().as_posix()}",
                "--initialize-insecure",
                f"--datadir={self.datadir.resolve().as_posix()}",
                f"--tmpdir={self.tmpdir.resolve().as_posix()}",
            ],
            timeout=180,
        )
        if init.returncode != 0:
            raise RuntimeError(f"mysqld 初始化数据目录失败:\n{init.stdout}\n{init.stderr}")

        log_file = open(self.log_path, "w", encoding="utf-8")
        self.process = subprocess.Popen(
            [
                str(tool_path(Path(self.basedir), "mysqld")),
                f"--defaults-extra-file={config.resolve().as_posix()}",
                f"--datadir={self.datadir.resolve().as_posix()}",
                f"--tmpdir={self.tmpdir.resolve().as_posix()}",
                "--console",
            ],
            stdout=log_file,
            stderr=subprocess.STDOUT,
        )
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            if self.process.poll() is not None:
                raise RuntimeError(f"mysqld 启动后退出:\n{self._read_log()}")
            try:
                with socket.create_connection(("127.0.0.1", self.port), timeout=1):
                    return
            except OSError:
                time.sleep(0.25)
        raise RuntimeError("等待 mysqld 启动超时")

    def create_database(self, name: str) -> None:
        result = self._cli("mysql", ["-e", f"CREATE DATABASE `{name}` CHARACTER SET utf8mb4"])
        if result.returncode != 0:
            raise RuntimeError(f"创建测试数据库失败:\n{result.stdout}\n{result.stderr}")

    def database_url(self, name: str) -> str:
        return f"mysql+aiomysql://root@127.0.0.1:{self.port}/{name}?charset=utf8mb4"

    def stop(self) -> None:
        """正常关闭实例；关闭失败时强制结束进程。最后删除临时目录。"""
        try:
            if self.process is not None and self.process.poll() is None:
                try:
                    self._cli("mysqladmin", ["shutdown"])
                except (subprocess.SubprocessError, OSError):
                    self.process.kill()
                try:
                    self.process.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(timeout=10)
        finally:
            shutil.rmtree(self.base, ignore_errors=True)
