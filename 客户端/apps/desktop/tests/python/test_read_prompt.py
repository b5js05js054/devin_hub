"""Exercise the Desktop prompt preview executable with owner-selected files."""

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


READER = Path(__file__).resolve().parents[2] / 'resources' / 'prompt-tools' / 'read_prompt.py'
TEXT_LIMIT = 1024 * 1024


class PromptPreviewTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def read(self, path):
        return subprocess.run([sys.executable, '-I', '-B', str(READER), str(path)],
                              capture_output=True, cwd=self.root, timeout=8)

    def archive(self, name, files):
        target = self.root / name
        with ZipFile(target, 'w', ZIP_DEFLATED) as archive:
            for member, data in files:
                archive.writestr(member, data)
        return target

    def test_preview_preserves_unicode_line_endings_and_source(self):
        path = self.root / '个人 指令.MD'
        text = '使用简短的小标题。\r\nKeep code examples short.\n'.encode()
        path.write_bytes(b'\xef\xbb\xbf' + text)
        result = self.read(path)
        self.assertEqual((result.returncode, result.stdout), (0, text), result.stderr)
        self.assertEqual(path.read_bytes(), b'\xef\xbb\xbf' + text)

    def test_zip_prefers_matching_basename_then_sole_markdown(self):
        for members, expected in [([('other.md', b'other'), ('notes/style.md', b'concise')], b'concise'),
                                  ([('notes/guide.MD', b'friendly'), ('example.txt', b'any')], b'friendly')]:
            with self.subTest(members=members):
                path = self.archive('style.zip', members)
                result = self.read(path)
                self.assertEqual((result.returncode, result.stdout), (0, expected), result.stderr)
                self.assertEqual(list(self.root.iterdir()), [path])

    def test_invalid_files_return_no_preview(self):
        for name, data in [('bad.md', b'\xff'), ('script.py', b'hello'), ('broken.zip', b'broken')]:
            path = self.root / name
            path.write_bytes(data)
            result = self.read(path)
            self.assertEqual((result.returncode, result.stdout), (2, b''))
        for members in [[], [('one.md', b'one'), ('two.md', b'two')],
                        [('a/pair.md', b'one'), ('b/pair.md', b'two')]]:
            path = self.archive('pair.zip', members)
            result = self.read(path)
            self.assertEqual((result.returncode, result.stdout), (2, b''))

    def test_byte_limits_apply_to_plain_archived_and_container_input(self):
        path = self.root / 'limit.md'
        path.write_bytes(b'x' * TEXT_LIMIT)
        self.assertEqual(len(self.read(path).stdout), TEXT_LIMIT)
        path.write_bytes(b'x' * (TEXT_LIMIT + 1))
        large_member = self.archive('large.zip', [('style.md', b'x' * (TEXT_LIMIT + 1))])
        oversized_zip = self.root / 'oversized.zip'
        with oversized_zip.open('wb') as stream:
            stream.truncate(8 * TEXT_LIMIT + 1)
        for large in (path, large_member, oversized_zip):
            with self.subTest(name=large.name):
                result = self.read(large)
                self.assertEqual((result.returncode, result.stdout), (3, b''))


if __name__ == '__main__':
    unittest.main()
