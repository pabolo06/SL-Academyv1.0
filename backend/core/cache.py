"""
SL Academy Platform - Redis Caching Layer
Provides caching decorators and utilities for performance optimization
"""

import asyncio
import hashlib
import json
import logging
from functools import wraps
from typing import Callable, Optional

import redis as redis_sync
import redis.asyncio as redis

logger = logging.getLogger(__name__)


class CacheDependencyUnavailable(RuntimeError):
    """Raised when a required Redis cache operation cannot be completed."""


# Lazy async client — initialized on first use inside an async context
_redis_client: Optional[redis.Redis] = None
_redis_disabled: bool = False  # set to True after a failed connection attempt
_redis_init_lock = asyncio.Lock()

# Lazy sync client — initialized on first use.
# No threading.Lock is used because this race is benign by design.
_sync_redis_client: Optional[redis_sync.Redis] = None
_sync_redis_disabled: bool = (
    False  # set to True after a failed ping; NEVER resets automatically
)


async def _get_redis() -> Optional[redis.Redis]:
    """
    Returns the async Redis client, connecting on first call.
    Returns None (and disables further attempts) if Redis is unavailable.
    """
    global _redis_client, _redis_disabled

    if _redis_disabled:
        return None

    if _redis_client is not None:
        return _redis_client

    async with _redis_init_lock:
        if _redis_client is not None:
            return _redis_client

        if _redis_disabled:
            return None

        client: Optional[redis.Redis] = None

        try:
            from core.config import settings

            if not settings.redis_url:
                _redis_disabled = True
                return None

            client = redis.from_url(
                settings.redis_url,
                socket_connect_timeout=2,
                socket_timeout=2,
                decode_responses=True,
            )
            await client.ping()
            _redis_client = client
            logger.info("Redis connected successfully.")
            return _redis_client

        except Exception as e:
            if client is not None:
                try:
                    await client.aclose()
                except Exception as close_error:
                    logger.debug(
                        "Failed Redis client cleanup failed.",
                        extra={"error_type": type(close_error).__name__},
                    )
            logger.warning(
                "Redis unavailable; cache disabled.",
                extra={"error_type": type(e).__name__},
            )
            _redis_disabled = (
                True  # persists across calls — read at the top of this function
            )
            return None


def cache_key(*args, **kwargs) -> str:
    """Generate cache key from function arguments."""
    key_data = json.dumps({"args": args, "kwargs": kwargs}, sort_keys=True, default=str)
    return hashlib.md5(key_data.encode(), usedforsecurity=False).hexdigest()


def cached(ttl: int = 300, prefix: str = ""):
    """
    Cache decorator for async functions.

    Args:
        ttl: Time to live in seconds
        prefix: Cache key prefix for namespacing

    Example:
        @cached(ttl=600, prefix="tracks")
        async def get_tracks(hospital_id: str):
            return fetch_tracks_from_db(hospital_id)
    """

    def decorator(func: Callable):
        @wraps(func)
        async def wrapper(*args, **kwargs):
            client = await _get_redis()
            if client is None:
                return await func(*args, **kwargs)

            key = f"{prefix}:{func.__name__}:{cache_key(*args, **kwargs)}"

            try:
                cached_value = await client.get(key)
                if cached_value:
                    logger.debug(f"Cache hit: {key}")
                    return json.loads(cached_value)

                logger.debug(f"Cache miss: {key}")
                result = await func(*args, **kwargs)

                await client.setex(key, ttl, json.dumps(result, default=str))
                return result

            except Exception as e:
                logger.error(
                    "Cache operation failed.", extra={"error_type": type(e).__name__}
                )
                return await func(*args, **kwargs)

        return wrapper

    return decorator


async def invalidate_cache(pattern: str) -> None:
    """
    Invalidate cache keys matching pattern.

    Args:
        pattern: Redis key pattern (supports wildcards *)

    Example:
        await invalidate_cache("tracks:*hospital-123*")
    """
    client = await _get_redis()
    if client is None:
        return

    try:
        cursor = 0
        deleted_count = 0

        while True:
            cursor, keys = await client.scan(cursor=cursor, match=pattern, count=100)
            if keys:
                deleted_count += await client.delete(*keys)

            if cursor == 0:
                break

        if deleted_count:
            logger.info(
                f"Invalidated {deleted_count} cache keys matching pattern: {pattern}"
            )
    except Exception as e:
        logger.error(
            "Cache invalidation failed.",
            extra={"error_type": type(e).__name__},
        )


async def get_redis_client() -> Optional[redis.Redis]:
    """
    Get the Redis client instance for direct access (e.g., in tests).

    Returns:
        Redis client or None if unavailable
    """
    return await _get_redis()


# Alias for backwards compatibility with tests
redis_client = get_redis_client


def get_sync_redis_client() -> Optional[redis_sync.Redis]:
    """
    Returns the synchronous Redis client, connecting on first call.

    Uses a ``ConnectionPool`` with ``max_connections=10`` and a 1-second
    connect timeout.  Once a connection failure is detected (ping raises),
    the circuit-breaker flag ``_sync_redis_disabled`` is set to ``True``
    permanently for the lifetime of the process — it is **never** reset
    automatically.

    No ``threading.Lock`` is used: a race condition during lazy
    initialization is benign by design (two threads may briefly create
    duplicate pools; the surviving reference is stable thereafter).

    Returns:
        Synchronous ``redis.Redis`` client or ``None`` if Redis is
        unavailable or ``settings.redis_url`` is empty / not configured.
    """
    global _sync_redis_client, _sync_redis_disabled

    if _sync_redis_disabled:
        return None

    if _sync_redis_client is not None:
        return _sync_redis_client

    try:
        from core.config import settings

        if not settings.redis_url:
            _sync_redis_disabled = True
            return None

        pool = redis_sync.ConnectionPool.from_url(
            settings.redis_url,
            max_connections=10,
            socket_connect_timeout=1,
            decode_responses=True,
        )
        client = redis_sync.Redis(connection_pool=pool)
        client.ping()
        _sync_redis_client = client
        logger.info("Sync Redis connected successfully.")
        return _sync_redis_client

    except Exception as e:
        logger.warning(
            "Sync Redis unavailable; cache disabled.",
            extra={"error_type": type(e).__name__},
        )
        _sync_redis_disabled = True
        return None


async def get_cache_stats() -> dict:
    """
    Get Redis cache statistics.

    Returns:
        Dictionary with cache metrics
    """
    client = await _get_redis()
    if client is None:
        raise CacheDependencyUnavailable("Cache dependency unavailable")

    try:
        info = await client.info()

        hits = info.get("keyspace_hits", 0)
        misses = info.get("keyspace_misses", 0)
        total = hits + misses
        hit_rate = (hits / total * 100) if total > 0 else 0

        return {
            "status": "active",
            "memory": {
                "used": info.get("used_memory_human", "N/A"),
                "peak": info.get("used_memory_peak_human", "N/A"),
                "fragmentation_ratio": info.get("mem_fragmentation_ratio", 0),
            },
            "stats": {
                "total_commands": info.get("total_commands_processed", 0),
                "hits": hits,
                "misses": misses,
                "hit_rate": round(hit_rate, 2),
            },
            "clients": {
                "connected": info.get("connected_clients", 0),
                "blocked": info.get("blocked_clients", 0),
            },
            "keys": {
                "total": await client.dbsize(),
            },
        }
    except Exception as exc:
        logger.error(
            "Cache statistics operation failed.",
            extra={"error_type": type(exc).__name__},
        )
        raise CacheDependencyUnavailable("Cache dependency unavailable") from exc
