"""Preview an owner-selected Markdown instruction file for Desktop.

The ZIP member selection follows gpt-instruct's read_prompt (see LICENSE).
The CLI writes UTF-8 text to stdout, exits 2 for invalid input and 3 for size limits.
"""

import os
import stat
import sys
import zlib
from lzma import LZMAError
from pathlib import Path, PurePosixPath
from zipfile import BadZipFile, ZipFile


MAX_TEXT_BYTES = 1024 * 1024
MAX_ZIP_BYTES = 8 * MAX_TEXT_BYTES


class SizeLimitExceeded(ValueError):
    """The selected document or its container exceeds its input limit."""


def read_prompt(path: Path) -> str:
    """Return the selected Markdown as UTF-8 text with original line endings."""
    extension = path.suffix.lower()
    if extension not in {'.md', '.zip'}:
        raise ValueError('unsupported file type')
    with path.open('rb') as source:
        metadata = os.fstat(source.fileno())
        if not stat.S_ISREG(metadata.st_mode):
            raise ValueError('expected a regular file')
        if metadata.st_size > (MAX_ZIP_BYTES if extension == '.zip' else MAX_TEXT_BYTES):
            raise SizeLimitExceeded()
        if extension == '.md':
            data = source.read(MAX_TEXT_BYTES + 1)
        else:
            with ZipFile(source) as archive:
                matches = [info for info in archive.infolist() if not info.is_dir()
                           and PurePosixPath(info.filename).suffix.lower() == '.md']
                expected = path.with_suffix('.md').name
                preferred = [info for info in matches if PurePosixPath(info.filename).name == expected]
                candidates = preferred or matches
                if len(candidates) != 1:
                    raise ValueError('expected one Markdown member')
                member = candidates[0]
                if member.file_size > MAX_TEXT_BYTES:
                    raise SizeLimitExceeded()
                with archive.open(member) as content:
                    data = content.read(MAX_TEXT_BYTES + 1)
    if len(data) > MAX_TEXT_BYTES:
        raise SizeLimitExceeded()
    return data.decode('utf-8-sig')


def main(argv: list[str]) -> int:
    """Write one selected file's preview and return its Desktop status code."""
    if len(argv) != 1:
        return 2
    try:
        text = read_prompt(Path(argv[0]))
    except SizeLimitExceeded:
        return 3
    except (OSError, ValueError, BadZipFile, RuntimeError, EOFError, zlib.error, LZMAError):
        return 2
    sys.stdout.buffer.write(text.encode('utf-8'))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
