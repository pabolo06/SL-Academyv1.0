from api.routes.health import _is_celery_broker_reachable


def test_redis_broker_unreachable_returns_false(monkeypatch):
    def raise_os_error(*args, **kwargs):
        raise OSError("connection refused")

    monkeypatch.setattr("api.routes.health.socket.create_connection", raise_os_error)

    assert _is_celery_broker_reachable("redis://localhost:6379/0") is False


def test_non_redis_broker_skips_tcp_probe():
    assert _is_celery_broker_reachable("memory://") is True
