from contextlib import nullcontext
from datetime import datetime, timezone
from unittest.mock import Mock
from app.reservations.service import ReservationService
from app.reservations import store


def test_list_returns_only_reconciled_ids(monkeypatch):
    service = object.__new__(ReservationService)
    service.clock = lambda: datetime(2026, 1, 1, tzinfo=timezone.utc)
    conn = Mock()
    conn.__enter__ = Mock(return_value=conn)
    conn.__exit__ = Mock(return_value=False)
    conn.transaction.return_value = nullcontext()
    rows = [('11111111-1111-1111-1111-111111111111',)]
    first = Mock(); first.fetchall.return_value = rows
    second = Mock(); second.fetchall.return_value = rows
    conn.execute.side_effect = [first, second]
    service._connect = lambda: conn
    monkeypatch.setattr(store, 'lock_lifecycle_rows', lambda c, ids, **kw: ids)
    monkeypatch.setattr(store, 'transition_and_release', lambda *a, **kw: 0)
    monkeypatch.setattr(store, 'reservation_view', lambda c, rid: {'reservation_id': rid})
    result = service.list_reservations('USER-A')
    sql, params = conn.execute.call_args_list[1].args
    assert 'ANY' in sql
    assert rows[0][0] in params[0]
    assert result['total'] == 1


def test_transition_does_not_report_commit_before_commit(caplog):
    from datetime import timedelta
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    conn = Mock()
    updated = Mock(); updated.fetchall.return_value = [('11111111-1111-1111-1111-111111111111', 'EXPIRED', now - timedelta(seconds=10))]
    grouped = Mock(); grouped.fetchall.return_value = [('ST-01', 'FAM_A', 1)]
    stock = Mock(); stock.rowcount = 1
    conn.execute.side_effect = [updated, grouped, stock]
    with caplog.at_level('INFO', logger='vinergy.expiry'):
        assert store.transition_and_release(conn, ['11111111-1111-1111-1111-111111111111'], now) == 1
    assert not caplog.records


def test_sweep_sets_timeout_before_taking_row_locks(monkeypatch):
    from app.reservations.config import ReservationSettings
    service = object.__new__(ReservationService)
    service.clock = lambda: datetime(2026, 1, 1, tzinfo=timezone.utc)
    service.settings = ReservationSettings(expiry_lock_timeout_ms=1234)
    conn = Mock()
    conn.__enter__ = Mock(return_value=conn); conn.__exit__ = Mock(return_value=False)
    conn.transaction.return_value = nullcontext()
    advisory = Mock(); advisory.fetchone.return_value = (True,)
    candidates = Mock(); candidates.fetchall.return_value = []
    conn.execute.side_effect = [advisory, candidates]
    service._connect = lambda: conn
    timeout = Mock()
    monkeypatch.setattr(store, 'set_lock_timeout', timeout)
    monkeypatch.setattr(store, 'lock_lifecycle_rows', lambda *a, **k: [])
    monkeypatch.setattr(store, 'transition_and_release', lambda *a, **k: 0)
    assert service.expire_due() == 0
    timeout.assert_called_once_with(conn, 1234)


def test_sweep_reports_delay_only_after_commit(monkeypatch, caplog):
    from contextlib import contextmanager
    from datetime import timedelta
    from app.reservations.config import ReservationSettings
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    service = object.__new__(ReservationService)
    service.clock = lambda: now
    service.settings = ReservationSettings(expiry_max_release_delay_seconds=60)
    conn = Mock()
    conn.__enter__ = Mock(return_value=conn); conn.__exit__ = Mock(return_value=False)
    committed = []
    @contextmanager
    def transaction():
        yield
        committed.append(True)
    conn.transaction.side_effect = transaction
    advisory = Mock(); advisory.fetchone.return_value = (True,)
    candidates = Mock(); candidates.fetchall.return_value = [('11111111-1111-1111-1111-111111111111',)]
    oldest = Mock(); oldest.fetchone.return_value = (now - timedelta(seconds=61),)
    conn.execute.side_effect = [advisory, candidates, oldest]
    service._connect = lambda: conn
    monkeypatch.setattr(store, 'set_lock_timeout', lambda *a: None)
    monkeypatch.setattr(store, 'lock_lifecycle_rows', lambda c, ids: ids)
    monkeypatch.setattr(store, 'transition_and_release', lambda *a, **kw: 1)
    class CommitFilter:
        def filter(self, record):
            assert committed
            return True
    import logging
    logger = logging.getLogger('vinergy.expiry')
    check = CommitFilter(); logger.addFilter(check)
    try:
        with caplog.at_level('WARNING', logger='vinergy.expiry'):
            assert service.expire_due() == 1
        assert 'exceeded target' in caplog.text
    finally:
        logger.removeFilter(check)
