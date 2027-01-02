"""Locate CMake for native probes, packaging tests and libmpv verification."""
import os
import shutil
import subprocess
import sys
from pathlib import Path


def find_cmake() -> str | None:
    found = shutil.which('cmake')
    if found or sys.platform != 'win32':
        return found

    # The Visual Studio C++ workload need not put its tools on PATH.
    programs = Path(os.environ.get('ProgramFiles(x86)', 'C:/Program Files (x86)'))
    vswhere = programs / 'Microsoft Visual Studio/Installer/vswhere.exe'
    if not vswhere.is_file():
        return None
    result = subprocess.check_output([
        str(vswhere), '-products', '*', '-sort', '-utf8', '-find',
        'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe',
    ], encoding='utf-8')
    return next((line for line in result.splitlines() if line), None)
