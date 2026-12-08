"""Periodic expiry reconciliation; database transactions provide cross-process coordination."""
import asyncio
import logging
import time

logger = logging.getLogger('vinergy.expiry')


async def run_expiry_loop(service, stop_event: asyncio.Event, interval: float) -> None:
    while not stop_event.is_set():
        started = time.monotonic()
        try:
            count = await asyncio.to_thread(service.expire_due)
            logger.info('Expiry sweep completed: transitioned=%s duration_ms=%.2f', count, (time.monotonic() - started) * 1000)
        except Exception:
            logger.exception('Expiry sweep failed; will retry')
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval)
        except asyncio.TimeoutError:
            pass
