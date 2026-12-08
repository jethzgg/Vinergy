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
    rid = '11111111-1111-1111-1111-111111111111'
    rows = [(rid, 'ACTIVE')]
    first = Mock(); first.fetchall.return_value = rows
    conn.execute.side_effect = [first]
    service._connect = lambda: conn
    monkeypatch.setattr(store, 'lock_lifecycle_rows', lambda c, ids, **kw: ids)
    monkeypatch.setattr(store, 'transition_and_release', lambda *a, **kw: 0)
    captured = {}

    def fake_views(c, ids, user_id, status=None):
        captured['ids'] = ids
        return [{'reservation_id': i} for i in ids]

    monkeypatch.setattr(store, 'reservation_views', fake_views)
    result = service.list_reservations('USER-A')
    assert captured['ids'] == [rid]
    assert result['total'] == 1


def test_transition_does_not_report_commit_before_commit(caplog):
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    conn = Mock()
    updated = Mock(); updated.fetchall.return_value = [('11111111-1111-1111-1111-111111111111',)]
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
    depth = [0]

    @contextmanager
    def transaction():
        depth[0] += 1
        try:
            yield
            if depth[0] == 1:
                committed.append(True)
        finally:
            depth[0] -= 1

    conn.transaction.side_effect = transaction
    advisory = Mock(); advisory.fetchone.return_value = (True,)
    candidates = Mock(); candidates.fetchall.return_value = [
        ('11111111-1111-1111-1111-111111111111', 'ST-01', 'FAM_A', now - timedelta(seconds=61)),
    ]
    stock_lock = Mock(); stock_lock.fetchone.return_value = (1,)
    conn.execute.side_effect = [advisory, candidates, stock_lock]
    service._connect = lambda: conn
    monkeypatch.setattr(store, 'set_lock_timeout', lambda *a: None)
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


def test_get_reservation_non_due_skips_stock_lock_and_transition(monkeypatch):
    from datetime import timedelta
    now = datetime(2026, 1, 1, tzinfo=timezone.utc)
    rid = '11111111-1111-1111-1111-111111111111'
    service = object.__new__(ReservationService)
    service.clock = lambda: now
    conn = Mock()
    conn.__enter__ = Mock(return_value=conn); conn.__exit__ = Mock(return_value=False)
    conn.transaction.return_value = nullcontext()
    locked_rows = Mock()
    locked_rows.fetchall.return_value = [(rid, 'ACTIVE', now + timedelta(minutes=5), 'ST-01', 'FAM_A')]
    conn.execute.side_effect = [locked_rows]
    service._connect = lambda: conn
    transition = Mock()
    monkeypatch.setattr(store, 'transition_and_release', transition)
    monkeypatch.setattr(store, 'reservation_view', lambda c, r: {'reservation_id': r, 'status': 'ACTIVE'})

    result = service.get_reservation('USER-A', rid)
    assert result == {'reservation_id': rid, 'status': 'ACTIVE'}
    assert conn.execute.call_count == 1
    transition.assert_not_called()
