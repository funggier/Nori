"""Language hint validation and names for STT model-declared choices.

Auto-detect is a worker capability, not proof that every manually pinned
language is supported. Only manifest-declared codes are offered as hints.
"""
from __future__ import annotations

import re

LANGUAGE_PATTERN = re.compile(r"[a-z]{2,3}(?:-[A-Za-z]{2,4})?\Z")
LANGUAGE_NAMES = {
    "af": "Afrikaans", "am": "Amharic", "ar": "Arabic", "az": "Azerbaijani",
    "be": "Belarusian", "bg": "Bulgarian", "bn": "Bengali", "ca": "Catalan",
    "cs": "Czech", "da": "Danish", "de": "German", "el": "Greek",
    "en": "English", "es": "Spanish", "et": "Estonian", "eu": "Basque",
    "fa": "Persian", "fi": "Finnish", "fr": "French", "gu": "Gujarati",
    "he": "Hebrew", "hi": "Hindi", "hr": "Croatian", "hu": "Hungarian",
    "id": "Indonesian", "is": "Icelandic", "it": "Italian", "ja": "Japanese",
    "ka": "Georgian", "kk": "Kazakh", "km": "Khmer", "kn": "Kannada",
    "ko": "Korean", "lo": "Lao", "lt": "Lithuanian", "lv": "Latvian",
    "mk": "Macedonian", "ml": "Malayalam", "mn": "Mongolian", "mr": "Marathi",
    "ms": "Malay", "my": "Burmese", "ne": "Nepali", "nl": "Dutch",
    "no": "Norwegian", "pa": "Punjabi", "pl": "Polish", "ps": "Pashto",
    "pt": "Portuguese", "ro": "Romanian", "ru": "Russian", "si": "Sinhala",
    "sk": "Slovak", "sl": "Slovenian", "sr": "Serbian", "sv": "Swedish",
    "sw": "Swahili", "ta": "Tamil", "te": "Telugu", "th": "ไทย",
    "tl": "Filipino", "tr": "Turkish", "uk": "Ukrainian", "ur": "Urdu",
    "uz": "Uzbek", "vi": "Vietnamese", "zh": "Chinese",
}

def language_label(code: str) -> str:
    if code == "auto":
        return "อัตโนมัติ (auto · หลายภาษา)"
    return f"{LANGUAGE_NAMES.get(code, code)} ({code})"

def language_choices(codes: list[str]) -> dict[str, str]:
    result = {language_label("auto"): "auto"}
    for code in codes:
        if LANGUAGE_PATTERN.fullmatch(code) and code != "auto":
            result[language_label(code)] = code
    return result


MAX_SELECTED_LANGUAGES = 16


def normalize_language_selection(
    selection: object, supported: list[str] | None = None,
) -> str | tuple[str, ...]:
    """Normalize auto/legacy single hint or an explicitly selected language set.

    The tuple retains order and distinguishes manual mode even for one item.
    This checks model-declared codes and rejects duplicates, empty lists and
    unsupported languages. It does not imply that a worker can restrict
    multi-language detection; that capability is verified separately.
    """
    if isinstance(selection, str):
        if supported is None:
            if selection != "auto" and not LANGUAGE_PATTERN.fullmatch(selection):
                raise ValueError("invalid language hint")
            return selection
        return validate_language(selection, supported)
    if (
        not isinstance(selection, list)
        or not 1 <= len(selection) <= MAX_SELECTED_LANGUAGES
        or any(not isinstance(code, str) or code == "auto"
               or not LANGUAGE_PATTERN.fullmatch(code) for code in selection)
        or len(set(selection)) != len(selection)
    ):
        raise ValueError("manual mode requires 1-16 distinct valid languages")
    if supported is not None and any(code not in supported for code in selection):
        raise ValueError("selected model does not support every chosen language")
    return tuple(selection)


def language_as_json(selection: str | tuple[str, ...]) -> str | list[str]:
    return list(selection) if isinstance(selection, tuple) else selection


def worker_language(selection: str | tuple[str, ...]) -> str | list[str] | None:
    if selection == "auto":
        return None
    if isinstance(selection, tuple):
        return selection[0] if len(selection) == 1 else list(selection)
    return selection


def validate_language(code: object, codes: list[str]) -> str:
    if not isinstance(code, str) or not LANGUAGE_PATTERN.fullmatch(code) and code != "auto":
        raise ValueError("invalid language hint")
    if code != "auto" and code not in codes:
        raise ValueError(f"model package does not declare {code}; choose auto or a declared language")
    return code
