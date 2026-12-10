"""Read the user's constraints before a provider can propose tool arguments."""

import math
import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

from app.stations.domain import FAMILY_CODES

ReplyLanguage = Literal["vi", "en"]

_SENTENCE_END = re.compile(r"[!?;\n]+|\.(?!\d)")
_FAMILY_CLAUSE_END = re.compile(r"[!?;\n]+|[.,](?!\d)")
_FAMILY_LABEL = r"(?:fam[_ -]|family\s+|nhom\s+|pin\s+)([ab])\b"
_FAMILY = re.compile(rf"\b{_FAMILY_LABEL}")
_FAMILY_CODE = re.compile(r"\bfam[_ -]([a-z0-9]+)\b")
_TOOL_ACTION = re.compile(
    r"\b(?:dat|tim|giu|chon|doi sang|search|find|look for|show|book|reserve|draft|hold|choose|select)\b"
)
_FAMILY_SELECTION = re.compile(
    r"\b(?:dang (?:su )?dung|(?:i'm|i am) using|i use|i have|one)\b"
)
_SHORT_FAMILY_ALTERNATIVE = re.compile(r"\s*(?:/\s*|(?:or|hay|hoac)\s+)([ab])\b")
_FAMILY_CHANGE = re.compile(
    rf"\s*(?:doi\s+tu|chuyen\s+tu|switch\s+from|change\s+from)\s+"
    rf"{_FAMILY_LABEL}\s+(?:sang|to)\s+{_FAMILY_LABEL}"
)
_NEGATED_FAMILY = re.compile(
    r"\b(?:khong|not|don't|never|no|without)\s+"
    r"(?:(?:muon|want to)\s+)?"
    r"(?:(?:phai|lay|dung|chon|dat|doi sang|use|book|choose|reserve|switch to)\s+)?"
    r"(?:(?:loai|type|nhom|pin|battery|of)\s+)*$"
)

_NUMBER = r"[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)"
_METRIC_UNIT = r"km|kilomet(?:ers?|res?)?|ki\s*lo\s*met|m|met(?:ers?|res?)?"
_OTHER_DISTANCE_UNIT = r"miles?|yards?|feet|dam"
_DISTANCE_START = r"(?<![\w.,+/⁄-])"
_DISTANCES = re.compile(rf"{_DISTANCE_START}({_NUMBER})\s*({_METRIC_UNIT})\b")
_OTHER_DISTANCE = re.compile(
    rf"{_DISTANCE_START}{_NUMBER}\s*(?:{_OTHER_DISTANCE_UNIT})\b"
)
_DISTANCE_RANGE = re.compile(
    rf"{_DISTANCE_START}(?:between\s+)?{_NUMBER}\s*(?:[-–—]|den|to|and)\s*{_NUMBER}\s*(?:{_METRIC_UNIT})\b"
)
_RADIUS_SIGNAL = re.compile(
    r"\b(?:ban kinh|pham vi|tam (?:di|voi|chay)|"
    r"(?:chi|con)\s+(?:(?:chi|con)\s+)?(?:di|chay)(?: duoc)?|(?:di|chay) duoc|"
    r"radius|battery range|remaining range|"
    r"can (?:only )?(?:drive|travel|go)|(?:drive|travel|go) (?:only|no more than))\b"
)
_PREFIX = (
    r"\b(?:trong(?: vong| tam)?|duoi|toi da|khong qua|under|within|at most|up to|"
    r"maximum(?: of)?|less than|no more than)\s+(?:(?:about|around|approximately|khoang)\s+)?"
)
_RADIUS_PREFIX = re.compile(rf"{_PREFIX}$")
_RADIUS_HINT = re.compile(
    rf"{_PREFIX}(?:{_NUMBER}(?![.,]\d)(?=\s*(?:[.!?;]|$))|"
    rf"(?:[+-]?[\d.,]+\s*|\w+\s+(?:(?:a|of|mot)\s+)?)(?:{_METRIC_UNIT}|{_OTHER_DISTANCE_UNIT})\b)"
)
_ALTERNATIVE = re.compile(r"\s*[,/]?\s*(?:or|hay|hoac)\s+")
_UNLIMITED = re.compile(
    r"\b(?:khong gioi han(?: ban kinh)?|no (?:radius )?limit|without (?:a )?radius limit)\b"
)
_AMBIGUOUS_SEPARATOR = re.compile(r"[+-]?[1-9]\d*[.,]\d{3}")

_VIETNAMESE = re.compile(
    r"\b(?:dat|tram|gan|nhom|giup|bao nhieu|ban kinh|pham vi|toi muon)\b"
)
_ENGLISH = re.compile(
    r"\b(?:please|book|reserve|reservation|draft|battery|swap|station|nearest|within|radius|find|show|"
    r"would like|can you|i need|i want|should i|switch from|thanks|one)\b"
)


@dataclass(frozen=True)
class TurnInput:
    family_code: str | None
    radius_km: float | None
    language: ReplyLanguage
    clarification: str | None = None


def _fold(message: str) -> str:
    text = (
        unicodedata.normalize("NFKC", message)
        .casefold()
        .replace("−", "-")
        .replace("’", "'")
    )
    text = re.sub(r"\bđừng\b", "khong", text)
    text = unicodedata.normalize("NFD", text.replace("đ", "d"))
    return "".join(char for char in text if not unicodedata.combining(char)).strip()


def _family_choices(clause: str) -> tuple[set[str], set[str]]:
    requested: set[str] = set()
    negated: set[str] = set()
    matches = list(_FAMILY.finditer(clause))
    change = _FAMILY_CHANGE.match(clause)
    if change and len(matches) == 2:
        return {f"FAM_{change[2].upper()}"}, set()
    selection = (
        _TOOL_ACTION.search(clause)
        or _FAMILY_SELECTION.search(clause)
        or _FAMILY.fullmatch(clause.strip())
    )
    for match in matches:
        codes = {f"FAM_{match[1].upper()}"}
        alternative = _SHORT_FAMILY_ALTERNATIVE.match(clause, match.end())
        if alternative:
            codes.add(f"FAM_{alternative[1].upper()}")
        if _NEGATED_FAMILY.search(clause[: match.start()]):
            negated.update(codes)
        elif selection:
            requested.update(codes)
    return requested, negated


def _family(text: str, selected: str | None) -> tuple[str | None, bool]:
    requested: set[str] = set()
    negated: set[str] = set()
    for clause in _FAMILY_CLAUSE_END.split(text):
        selection = _TOOL_ACTION.search(clause) or _FAMILY_CODE.fullmatch(
            clause.strip()
        )
        if selection and any(
            f"FAM_{match[1].upper()}" not in FAMILY_CODES
            for match in _FAMILY_CODE.finditer(clause)
        ):
            return None, True
        choices, exclusions = _family_choices(clause)
        requested.update(choices)
        negated.update(exclusions)
    if len(requested) > 1 or requested & negated:
        return None, True
    if requested:
        return requested.pop(), False
    return selected, bool(negated and (selected is None or selected in negated))


def _clause_radius(clause: str) -> tuple[float | None, bool]:
    signal = _RADIUS_SIGNAL.search(clause)
    if _DISTANCE_RANGE.search(clause):
        return None, True
    distances: list[re.Match[str]] = []
    for match in _DISTANCES.finditer(clause):
        prefix = clause[: match.start()]
        if (
            signal
            or _RADIUS_PREFIX.search(prefix)
            or (distances and _ALTERNATIVE.fullmatch(prefix[distances[-1].end() :]))
        ):
            distances.append(match)
    if not distances:
        unclear = _RADIUS_HINT.search(clause) or (
            signal and _TOOL_ACTION.search(clause)
        )
        return None, bool(unclear and not _UNLIMITED.search(clause))
    if _OTHER_DISTANCE.search(clause):
        return None, True
    values = set()
    for number, unit in (match.groups() for match in distances):
        if _AMBIGUOUS_SEPARATOR.fullmatch(number):
            return None, True
        value = float(number.replace(",", "."))
        value = value if unit.startswith("k") else value / 1000
        if not math.isfinite(value) or value <= 0:
            return None, True
        values.add(value)
    return (values.pop(), False) if len(values) == 1 else (None, True)


def _radius(text: str) -> tuple[float | None, bool]:
    values: set[float] = set()
    for clause in _SENTENCE_END.split(text):
        radius, unclear = _clause_radius(clause)
        if unclear:
            return None, True
        if radius is not None:
            values.add(radius)
    if len(values) > 1:
        return None, True
    return next(iter(values), None), False


def read_turn_input(message: str, selected_family: object) -> TurnInput:
    text = _fold(message)
    language: ReplyLanguage = (
        "en" if _ENGLISH.search(text) and not _VIETNAMESE.search(text) else "vi"
    )
    selected = (
        selected_family
        if isinstance(selected_family, str) and selected_family in FAMILY_CODES
        else None
    )
    family, unclear_family = _family(text, selected)
    radius, unclear_radius = _radius(text)
    clarification = None
    if unclear_radius:
        clarification = (
            "What maximum travel distance should I use? Resend your request with one positive value in m or km."
            if language == "en"
            else "Bạn muốn giới hạn tầm đi tối đa bao nhiêu? Hãy gửi lại yêu cầu kèm một số dương theo m hoặc km."
        )
    elif unclear_family:
        clarification = (
            "Which battery family should I use? Resend your request with either FAM_A or FAM_B."
            if language == "en"
            else "Bạn muốn dùng nhóm pin nào? Hãy gửi lại yêu cầu với FAM_A hoặc FAM_B."
        )
    return TurnInput(family, radius, language, clarification)
