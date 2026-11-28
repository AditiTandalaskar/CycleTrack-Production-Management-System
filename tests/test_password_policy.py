import pytest

from app.auth import validate_new_password


@pytest.mark.parametrize("pw", ["Shift2026", "cnc8vmc2plant", "A1b2c3d4"])
def test_strong_passwords_pass(pw):
    assert validate_new_password(pw) is None


@pytest.mark.parametrize(
    "pw, reason",
    [
        ("abc12", "at least 8"),
        ("onlyletters", "letters and numbers"),
        ("1234567890", "letters and numbers"),
        ("", "at least 8"),
    ],
)
def test_weak_passwords_are_refused(pw, reason):
    assert reason in validate_new_password(pw)
