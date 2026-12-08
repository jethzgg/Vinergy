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


def test_read_endpoints(monkeypatch):
    monkeypatch.setattr(app.state, 'reservation_service', FakeService())
    with TestClient(app) as client:
        assert client.get('/api/v1/reservations?status=ACTIVE').json()['query']['status'] == 'ACTIVE'
        assert client.get(f'/api/v1/reservations/{RID}').json()['reservation']['reservation_id'] == RID
