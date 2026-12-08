import pytest
from app.errors import ApiError
from app.reservations.validation import (
    parse_cancel_request,
    parse_reservation_id,
    parse_reservation_list_query,
)

RID = '12345678-1234-1234-1234-123456789abc'


def _reasons(exc) -> list[tuple[str, str]]:
    assert exc.value.status == 400
    assert exc.value.code == 'INVALID_INPUT'
    return [(d['field'], d['reason']) for d in exc.value.details]


def test_reservation_id_rejects_invalid_and_unknown_query():
    with pytest.raises(ApiError) as e1:
        parse_reservation_id('bad')
    assert _reasons(e1) == [('reservation_id', 'INVALID_FORMAT')]

    with pytest.raises(ApiError) as e2:
        parse_reservation_id(RID, ['owner', 'owner'])
    assert _reasons(e2) == [('owner', 'UNKNOWN_PARAM')]

    with pytest.raises(ApiError) as e3:
        parse_reservation_id('bad', ['owner'])
    assert _reasons(e3) == [('reservation_id', 'INVALID_FORMAT'), ('owner', 'UNKNOWN_PARAM')]


def test_cancel_request_collects_path_body_and_query_errors_in_order():
    assert parse_cancel_request(RID, {}, []) == RID
    with pytest.raises(ApiError) as exc:
        parse_cancel_request('bad', {'extra': 1, 'owner': 'USER-B'}, ['demo_user', 'demo_user'])
    assert _reasons(exc) == [
        ('reservation_id', 'INVALID_FORMAT'),
        ('extra', 'UNKNOWN_FIELD'),
        ('owner', 'UNKNOWN_FIELD'),
        ('demo_user', 'UNKNOWN_PARAM'),
    ]


def test_status_filter_validation():
    assert parse_reservation_list_query([]) is None
    assert parse_reservation_list_query([('status', 'ACTIVE')]) == 'ACTIVE'
    cases = [
        ([('status', '')], [('status', 'EMPTY')]),
        ([('status', 'active')], [('status', 'NOT_IN_ENUM')]),
        ([('status', 'ACTIVE'), ('status', 'ACTIVE')], [('status', 'DUPLICATE_PARAM')]),
        ([('owner', 'x')], [('owner', 'UNKNOWN_PARAM')]),
        ([('status', ''), ('owner', 'x')], [('status', 'EMPTY'), ('owner', 'UNKNOWN_PARAM')]),
    ]
    for items, expected in cases:
        with pytest.raises(ApiError) as exc:
            parse_reservation_list_query(items)
        assert _reasons(exc) == expected
