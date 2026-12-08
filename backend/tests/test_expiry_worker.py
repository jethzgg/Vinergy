import asyncio
import pytest
from app.reservations.expiry_worker import run_expiry_loop


@pytest.mark.asyncio
async def test_worker_runs_immediately_and_recovers_from_failure():
    stop = asyncio.Event()
    class Service:
        calls = 0
        def expire_due(self):
            self.calls += 1
            if self.calls == 1:
                raise RuntimeError('temporary failure')
            stop.set()
            return 0
    svc = Service()
    await asyncio.wait_for(run_expiry_loop(svc, stop, 0.01), 1)
    assert svc.calls == 2


def test_expiry_lock_timeout_configuration(monkeypatch):
    from app.reservations.config import ReservationSettings
    monkeypatch.setenv('EXPIRY_LOCK_TIMEOUT_MS', '1200')
    assert ReservationSettings.from_env().expiry_lock_timeout_ms == 1200
    monkeypatch.setenv('EXPIRY_LOCK_TIMEOUT_MS', '0')
    with pytest.raises(ValueError):
        ReservationSettings.from_env()


@pytest.mark.asyncio
async def test_shutdown_waits_for_inflight_sweep():
    import threading
    entered = threading.Event()
    release = threading.Event()
    stop = asyncio.Event()
    class Service:
        def expire_due(self):
            entered.set()
            assert release.wait(2)
            return 0
    task = asyncio.create_task(run_expiry_loop(Service(), stop, 30))
    try:
        assert await asyncio.to_thread(entered.wait, 1)
        stop.set()
        await asyncio.sleep(0)
        assert not task.done()
    finally:
        release.set()
        await asyncio.wait_for(task, 2)


def test_expiry_settings_validation(monkeypatch):
    from app.reservations.config import ReservationSettings
    monkeypatch.setenv('EXPIRY_WORKER_ENABLED', '')
    assert ReservationSettings.from_env().expiry_worker_enabled is True
    monkeypatch.setenv('EXPIRY_WORKER_ENABLED', 'false')
    assert ReservationSettings.from_env().expiry_worker_enabled is False
    monkeypatch.setenv('EXPIRY_WORKER_ENABLED', 'yes')
    with pytest.raises(ValueError):
        ReservationSettings.from_env()
    with pytest.raises(ValueError):
        ReservationSettings(expiry_worker_enabled='false')
    with pytest.raises(ValueError):
        ReservationSettings(expiry_sweep_interval_seconds=61, expiry_max_release_delay_seconds=60)


@pytest.mark.asyncio
async def test_worker_logs_skipped_lock_at_debug_and_retries_quickly_on_failure(caplog, monkeypatch):
    from app.reservations import expiry_worker
    waits = []
    real_wait_for = asyncio.wait_for

    async def capture_wait_for(awaitable, timeout):
        waits.append(timeout)
        return await real_wait_for(awaitable, min(timeout, 0.01))

    monkeypatch.setattr(expiry_worker.asyncio, 'wait_for', capture_wait_for)
    stop = asyncio.Event()

    class Service:
        calls = 0

        def expire_due(self):
            self.calls += 1
            if self.calls == 1:
                return None
            if self.calls == 2:
                raise RuntimeError('db hiccup')
            stop.set()
            return 0

    with caplog.at_level('DEBUG', logger='vinergy.expiry'):
        await real_wait_for(run_expiry_loop(Service(), stop, 30), 2)

    assert any(r.levelname == 'DEBUG' and 'skipped' in r.message for r in caplog.records)
    assert not any('transitioned=None' in r.message for r in caplog.records)
    assert waits[1] == expiry_worker.RETRY_DELAY_SECONDS
