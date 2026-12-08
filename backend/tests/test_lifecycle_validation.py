import pytest
from app.errors import ApiError
from app.reservations.validation import parse_reservation_id, parse_reservation_list_query


def test_reservation_id_rejects_invalid_and_unknown_query():
    with pytest.raises(ApiError):
        parse_reservation_id('bad')
    with pytest.raises(ApiError):
        parse_reservation_id('12345678-1234-1234-1234-123456789abc', ['owner'])


def test_status_filter_validation():
    assert parse_reservation_list_query([]) is None
    assert parse_reservation_list_query([('status', 'ACTIVE')]) == 'ACTIVE'
    for items in [[('status', '')], [('status', 'active')], [('status', 'ACTIVE'), ('status', 'ACTIVE')], [('owner', 'x')]]:
        with pytest.raises(ApiError):
            parse_reservation_list_query(items)
