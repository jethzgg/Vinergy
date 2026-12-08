from fastapi.testclient import TestClient
from app.main import app

RID = '12345678-1234-1234-1234-123456789abc'

class FakeService:
    from app.reservations.config import ReservationSettings
    settings = ReservationSettings(expiry_worker_enabled=False)
    def authenticate(self, sid): return 'USER-A'
    def check_csrf(self, sid, token): pass
    def cancel(self, user, rid): return {'reservation_id': rid, 'status': 'CANCELLED'}
    def get_reservation(self, user, rid): return {'reservation_id': rid, 'status': 'ACTIVE'}
    def list_reservations(self, user, status): return {'is_simulated': True, 'query': {'status': status}, 'total': 0, 'reservations': []}


def test_cancel_accepts_empty_body_and_rejects_unknown(monkeypatch):
    monkeypatch.setattr(app.state, 'reservation_service', FakeService())
    with TestClient(app) as client:
        result = client.post(f'/api/v1/reservations/{RID}/cancel')
        assert result.status_code == 200
        assert result.json()['reservation']['status'] == 'CANCELLED'
        assert client.post(f'/api/v1/reservations/{RID}/cancel', json={'owner': 'x'}).status_code == 400
        combined = client.post('/api/v1/reservations/bad-id/cancel?owner=USER-B', json={'extra': 1})
        assert combined.status_code == 400
        err = combined.json()['error']
        assert err['code'] == 'INVALID_INPUT'
        assert [(d['field'], d['reason']) for d in err['details']] == [
            ('reservation_id', 'INVALID_FORMAT'),
            ('extra', 'UNKNOWN_FIELD'),
            ('owner', 'UNKNOWN_PARAM'),
        ]
        bad_json = client.post(
            f'/api/v1/reservations/{RID}/cancel',
            content=b'{',
            headers={'Content-Type': 'application/json'},
        )
        assert bad_json.status_code == 400
        assert bad_json.json()['error']['code'] == 'INVALID_INPUT'
        non_obj = client.post(f'/api/v1/reservations/{RID}/cancel', json=[1])
        assert non_obj.status_code == 400
        assert non_obj.json()['error']['code'] == 'INVALID_INPUT'
        wrong_ct = client.post(
            f'/api/v1/reservations/{RID}/cancel',
            content=b'x',
            headers={'Content-Type': 'text/plain'},
        )
        assert wrong_ct.status_code == 415
        assert wrong_ct.json()['error']['code'] == 'UNSUPPORTED_MEDIA_TYPE'


def test_read_endpoints(monkeypatch):
    monkeypatch.setattr(app.state, 'reservation_service', FakeService())
    with TestClient(app) as client:
        assert client.get('/api/v1/reservations?status=ACTIVE').json()['query']['status'] == 'ACTIVE'
        assert client.get(f'/api/v1/reservations/{RID}').json()['reservation']['reservation_id'] == RID
        bad_status = client.get('/api/v1/reservations?status=bad')
        assert bad_status.status_code == 400
        assert bad_status.json()['error']['code'] == 'INVALID_INPUT'
        bad_id = client.get('/api/v1/reservations/bad-id')
        assert bad_id.status_code == 400
        assert bad_id.json()['error']['code'] == 'INVALID_INPUT'


def test_lifespan_starts_and_stops_expiry_worker_when_enabled(monkeypatch):
    import threading
    from app.reservations.config import ReservationSettings

    ran = threading.Event()

    class WorkerService(FakeService):
        settings = ReservationSettings(expiry_worker_enabled=True, expiry_sweep_interval_seconds=1)

        def expire_due(self):
            ran.set()
            return 0

    monkeypatch.setattr(app.state, 'reservation_service', WorkerService())
    with TestClient(app) as client:
        assert ran.wait(2)
        assert client.get('/health').status_code == 200
