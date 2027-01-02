"""변환 전후의 검사. Blender 없이 실행할 수 있어 CI에서 시험한다.

검사를 더 붙이려면(#25) 설명(VRMC_vrm)을 받아 문제 목록을 돌려주는 함수를 CHECKS에 넣는다.
"""
import hashlib
import json
import struct
from pathlib import Path

VOWELS = ("aa", "ih", "ou", "ee", "oh")
EMOTIONS = ("neutral", "happy", "angry", "sad", "relaxed", "surprised")


def approval_problems(source, assets):
    """입력 파일의 해시가 가공과 상업 이용을 허락한 기록에 있는지 본다. 없으면 아무 모델이나 변환된다."""
    digest = hashlib.sha256(Path(source).read_bytes()).hexdigest()
    records = []
    for name in ("licenses.manifest.json", "local/licenses.manifest.json"):
        path = Path(assets) / name
        if path.exists():
            records += json.loads(path.read_text(encoding="utf-8"))
    for record in records:
        if record.get("sha256") == digest and record.get("modification") == "allow" \
                and record.get("commercial_use") == "allow":
            return []
    return [f"입력이 승인 기록에 없음 (sha256 {digest}, modification과 commercial_use가 allow여야 함)"]


def check_meta(vrm):
    """이용 조건이 빠진 결과물을 막는다. 값이 충분한지는 라이선스 게이트(#3)가 본다."""
    if vrm.get("specVersion") != "1.0":
        return ["specVersion이 1.0이 아님"]
    meta = vrm.get("meta") or {}
    return [] if all(meta.get(key) for key in ("name", "authors", "licenseUrl")) else ["meta의 name, authors, licenseUrl이 필요함"]


def check_expressions(vrm):
    """애드온은 빈 표정도 내보내므로 이름만 보면 안 된다. 모음은 모양 연결이 있어야 입이 움직인다."""
    preset = (vrm.get("expressions") or {}).get("preset") or {}
    problems = [f"{name}: 움직이는 모양이 없음" for name in VOWELS if not preset.get(name, {}).get("morphTargetBinds")]
    if "neutral" not in preset:
        problems.append("neutral: 표정이 없음")
    problems += [f"{name}: overrideMouth가 none이 아님" for name in EMOTIONS
                 if preset.get(name, {}).get("overrideMouth", "none") != "none"]
    return problems


CHECKS = [check_meta, check_expressions]


def output_problems(path):
    """내보낸 파일을 다시 읽어 검사한다. 파일이 생긴 것만으로는 성공이 아니다."""
    data = Path(path).read_bytes()
    try:
        magic, _, total, length, kind = struct.unpack_from("<4sIII4s", data)
        if magic != b"glTF" or kind != b"JSON" or total != len(data):
            raise ValueError
        vrm = json.loads(data[20:20 + length])["extensions"]["VRMC_vrm"]
    except (struct.error, ValueError, KeyError):
        return ["VRM 파일이 아님"]
    return [problem for check in CHECKS for problem in check(vrm)]
