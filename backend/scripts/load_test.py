"""Run a bounded HTTP load test against a local SL Academy service."""

from __future__ import annotations

import argparse
import asyncio
import statistics
import time
from urllib.parse import urlparse

import httpx


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run a bounded HTTP load test.")
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--endpoint", default="/health")
    parser.add_argument("--concurrency", type=int, default=20)
    parser.add_argument("--requests", type=int, default=200)
    parser.add_argument("--allow-remote", action="store_true")
    return parser.parse_args()


def validate_args(args: argparse.Namespace) -> None:
    parsed = urlparse(args.base_url)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError("--base-url deve ser uma URL HTTP válida")
    if not args.endpoint.startswith("/"):
        raise ValueError("--endpoint deve começar com /")
    if args.concurrency < 1 or args.requests < 1:
        raise ValueError("--concurrency e --requests devem ser maiores que zero")
    if not args.allow_remote and parsed.hostname not in {
        "localhost",
        "127.0.0.1",
        "::1",
    }:
        raise ValueError("Alvos remotos exigem --allow-remote")


async def run_load_test(args: argparse.Namespace) -> None:
    target = f"{args.base_url.rstrip('/')}{args.endpoint}"
    semaphore = asyncio.Semaphore(args.concurrency)
    limits = httpx.Limits(
        max_connections=args.concurrency,
        max_keepalive_connections=args.concurrency,
    )
    durations: list[float] = []
    statuses: list[int] = []
    failures: list[str] = []

    async with httpx.AsyncClient(timeout=10.0, limits=limits) as client:

        async def request_once() -> None:
            async with semaphore:
                started_at = time.perf_counter()
                try:
                    response = await client.get(target)
                    statuses.append(response.status_code)
                except httpx.HTTPError as error:
                    failures.append(type(error).__name__)
                finally:
                    durations.append((time.perf_counter() - started_at) * 1000)

        started_at = time.perf_counter()
        await asyncio.gather(*(request_once() for _ in range(args.requests)))
        elapsed = time.perf_counter() - started_at

    ordered_durations = sorted(durations)
    percentile_index = min(
        len(ordered_durations) - 1, int(len(ordered_durations) * 0.95)
    )
    success_count = sum(200 <= status < 400 for status in statuses)
    print(f"Target: {target}")
    print(f"Requests: {args.requests} | Concurrency: {args.concurrency}")
    print(f"Success: {success_count} | Failures: {len(failures)}")
    print(f"Throughput: {args.requests / elapsed:.1f} req/s")
    print(f"Latency p50: {statistics.median(durations):.1f} ms")
    print(f"Latency p95: {ordered_durations[percentile_index]:.1f} ms")
    print(f"Latency max: {max(durations):.1f} ms")
    print(
        f"Status codes: {dict((status, statuses.count(status)) for status in sorted(set(statuses)))}"
    )
    if failures:
        print(
            f"Failure types: {dict((failure, failures.count(failure)) for failure in sorted(set(failures)))}"
        )


if __name__ == "__main__":
    arguments = parse_args()
    validate_args(arguments)
    asyncio.run(run_load_test(arguments))
