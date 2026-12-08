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
