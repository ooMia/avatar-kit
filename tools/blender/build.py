"""승인된 .blend를 VRM 1.0으로 내보낸다. Blender 안에서만 실행한다.

blender -b <input.blend> --python-exit-code 1 -P tools/blender/build.py -- <output.vrm> [--assets <dir>]

--python-exit-code를 -P보다 앞에 두지 않으면 아래의 예외가 나도 종료 코드가 0이다.
"""
import os
import sys
from pathlib import Path

import bpy

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import qa  # noqa: E402


def read_arguments(argv):
    """"--" 뒤의 값만 읽는다. 앞의 값은 Blender의 것이다."""
    rest = argv[argv.index("--") + 1:] if "--" in argv else []
    if len(rest) == 3 and rest[1] == "--assets":
        output, assets = rest[0], rest[2]
    elif len(rest) == 1:
        output, assets = rest[0], HERE.parents[1] / "assets"
    else:
        raise ValueError("사용법: -- <output.vrm> [--assets <dir>]")
    if not output.lower().endswith(".vrm"):
        raise ValueError("출력은 .vrm이어야 함")
    return Path(output).resolve(), Path(assets).resolve()


def require(problems):
    if problems:
        raise RuntimeError("; ".join(problems))


def main():
    """승인 확인, 임시 파일로 내보내기, 다시 읽어 검사, 통과한 것만 제자리에 두기 순서다."""
    output, assets = read_arguments(sys.argv)
    source = bpy.data.filepath
    if not source:
        raise RuntimeError("입력 .blend가 열리지 않음")
    require(qa.approval_problems(source, assets))
    draft = output.with_name(output.stem + ".draft.vrm")
    try:
        if bpy.ops.export_scene.vrm(filepath=str(draft)) != {"FINISHED"}:
            raise RuntimeError("VRM 내보내기가 끝나지 않음")
        require(qa.output_problems(draft))
        os.replace(draft, output)
    finally:
        draft.unlink(missing_ok=True)
    print(f"OK {output.name}")


main()
