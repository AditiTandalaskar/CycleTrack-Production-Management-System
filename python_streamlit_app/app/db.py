from contextlib import contextmanager
from typing import Iterator
import mysql.connector
from mysql.connector import pooling
from app.config import load_config

_pool: pooling.MySQLConnectionPool | None = None


def get_pool() -> pooling.MySQLConnectionPool:
    global _pool
    if _pool is None:
        cfg = load_config()
        _pool = pooling.MySQLConnectionPool(
            pool_name="aavishkar_pool",
            pool_size=5,
            pool_reset_session=True,
            host=cfg.db_host,
            port=cfg.db_port,
            database=cfg.db_name,
            user=cfg.db_user,
            password=cfg.db_password,
            autocommit=False,
        )
    return _pool


@contextmanager
def db_connection() -> Iterator[mysql.connector.MySQLConnection]:
    conn = get_pool().get_connection()
    try:
        yield conn
    finally:
        conn.close()
