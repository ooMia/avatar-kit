"""시험 입력을 만든다. 저장소가 만든 도형 VRM을 가져와 .blend로 저장한다. 남의 에셋은 쓰지 않는다."""
import sys

import addon_utils
import bpy

source, target = sys.argv[sys.argv.index("--") + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
addon_utils.enable("bl_ext.user_default.vrm", default_set=True, handle_error=None)
if bpy.ops.import_scene.vrm(filepath=source) != {"FINISHED"}:
    raise RuntimeError("시험 모델을 가져오지 못함")
bpy.ops.wm.save_as_mainfile(filepath=target)
