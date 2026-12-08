"""Periodic expiry reconciliation; database transactions provide cross-process coordination."""
import asyncio
import logging
import time

logger = logging.getLogger('vinergy.expiry')
RETRY_DELAY_SECONDS = 5.0


async def run_expiry_loop(service, stop_event: asyncio.Event, interval: float) -> None:
    while not stop_event.is_set():
        started = time.monotonic()
        try:
            count = await asyncio.to_thread(service.expire_due)
        except Exception:
            logger.exception('Expiry sweep failed; will retry')
            wait_seconds = min(interval, RETRY_DELAY_SECONDS)
        else:
            duration_ms = (time.monotonic() - started) * 1000
            if count is None:
                logger.debug('Expiry sweep skipped: lock held duration_ms=%.2f', duration_ms)
            elif count == 0:
                logger.debug('Expiry sweep completed: transitioned=0 duration_ms=%.2f', duration_ms)
            else:
                logger.info('Expiry sweep completed: transitioned=%s duration_ms=%.2f', count, duration_ms)
            wait_seconds = max(0.0, interval - (time.monotonic() - started))
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=wait_seconds)
        except asyncio.TimeoutError:
            pass
