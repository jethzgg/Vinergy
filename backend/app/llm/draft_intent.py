"""Recognize explicit draft choices before executing a provider's write tool."""

import re
from dataclasses import dataclass
from typing import Any

from app.llm.turn_input import ReplyLanguage

_BOOKING = re.compile(r"\b(?:đặt|giữ|book|reserve)\b", re.IGNORECASE)
_NEGATION = re.compile(
    r"\b(?:(?:don['’]t|do not|never|đừng)\b[^.!?,;\n]*"
    r"|(?:không|chưa|not)\s+(?:(?:muốn|cần|vội|nên|want to|need to|to)\s+)*)$",
    re.IGNORECASE,
)
_CHARGING = re.compile(r"\b(?:cổng sạc|trạm sạc|charging ports?)\b", re.IGNORECASE)
_QUANTITY = re.compile(
    r"(?<![\w.,])([+-]?\d+(?:[.,]\d+)?|không|nửa|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|nhiều|"
    r"zero|no|half|two|three|four|five|six|seven|eight|nine|ten|multiple|several)"
    r"\s*(?:viên\s+|cục\s+|quả\s+)?(?:fam[_ -][ab]\s+)?(?:pin|batter(?:y|ies))\b",
    re.IGNORECASE,
)
_STATION = re.compile(r"(?<![\w-])ST-\d+(?![\w-])", re.IGNORECASE)
_NEAREST = re.compile(r"\b(?:gần nhất|nearest|closest)\b", re.IGNORECASE)

# The UI appends explicit corrections to preserve the original radius in the same message.
_ONE_BATTERY = "tôi đổi số lượng thành đúng 1 pin."
_NEAREST_STATION = (
    "đổi trạm sang trạm đổi pin đủ điều kiện gần nhất trong cùng phạm vi."
)
_SEARCH_INSTEAD = (
    "tôi muốn chuyển sang tìm trạm đổi pin.",
    "tôi chỉ muốn tìm trạm sạc và xem chỉ đường.",
)


@dataclass(frozen=True)
class DraftIntent:
    station_id: str | None = None
    use_nearest: bool = False
    clarification: str | None = None

    def allows(self, arguments: dict[str, Any]) -> bool:
        if self.clarification:
            return False
        if self.station_id is not None:
            return arguments.get("station_id") == self.station_id
        return self.use_nearest and arguments.get("use_nearest") is True


def read_draft_intent(message: str, language: ReplyLanguage) -> DraftIntent | None:
    text = message.strip()
    last_line = text.rpartition("\n")[2].casefold()
    booking = _BOOKING.search(text)
    if (
        booking is None
        or last_line in _SEARCH_INSTEAD
        or _NEGATION.search(text[: booking.start()])
    ):
        return None
    if _CHARGING.search(text, booking.end()):
        return DraftIntent(
            clarification=(
                "Charging ports are available for search and directions only."
                if language == "en"
                else "Cổng sạc chỉ hỗ trợ tìm kiếm và chỉ đường."
            )
        )
    if last_line != _ONE_BATTERY and any(
        not re.fullmatch(r"0*1(?:[.,]0+)?", match[1])
        for match in _QUANTITY.finditer(text, booking.end())
    ):
        return DraftIntent(
            clarification=(
                "Each reservation is for one battery. Would you like a draft for one?"
                if language == "en"
                else "Mỗi đơn chỉ được đặt 1 pin. Bạn có muốn chuẩn bị bản nháp 1 pin không?"
            )
        )
    if last_line == _NEAREST_STATION:
        return DraftIntent(use_nearest=True)
    stations = {match[0].upper() for match in _STATION.finditer(text)}
    if len(stations) == 1:
        return DraftIntent(station_id=next(iter(stations)))
    if not stations and _NEAREST.search(text):
        return DraftIntent(use_nearest=True)
    return DraftIntent(
        clarification=(
            "Which station should I use for the draft, or should I choose the nearest eligible station?"
            if language == "en"
            else "Bạn muốn chuẩn bị bản nháp tại trạm nào, hay tại trạm gần nhất đủ điều kiện?"
        )
    )
