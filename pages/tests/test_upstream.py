"""Check the compatibility audit against real temporary Git histories."""
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

inspect_upstream = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'check_upstream.py'))['inspect_upstream']


class UpstreamCompatibility(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='upstream-check-')
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.git('init', '--initial-branch=main')
        (self.root / '_worker.js').write_bytes(b'original\r\n')
        self.commit('upstream baseline')
        self.git('branch', 'upstream')

    def git(self, *args):
        return subprocess.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
                               *args], cwd=self.root, check=True, capture_output=True)

    def commit(self, message):
        self.git('add', '.')
        self.git('commit', '-m', message)

    def inspect(self):
        return inspect_upstream('upstream', cwd=self.root)

    def test_additions_are_allowed(self):
        (self.root / 'pages').mkdir()
        (self.root / 'pages/router.js').write_text('extension')
        self.commit('add page')
        result = self.inspect()
        self.assertEqual(result['changed'], [])
        self.assertEqual(result['files'], 1)
        self.assertEqual(result['pending'], 0)

    def test_committed_and_uncommitted_modifications_are_rejected(self):
        (self.root / '_worker.js').write_text('patched upstream')
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])
        self.git('add', '.')
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])
        self.commit('modify upstream')
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])

    def test_renaming_upstream_is_rejected(self):
        self.git('mv', '_worker.js', 'renamed.js')
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])

    def test_deleting_upstream_is_rejected(self):
        (self.root / '_worker.js').unlink()
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])

    def test_replacing_upstream_with_symlink_is_rejected(self):
        (self.root / '_worker.js').unlink()
        (self.root / '_worker.js').symlink_to('extension.js')
        self.assertEqual(self.inspect()['changed'], ['_worker.js'])

    def test_new_remote_revision_can_merge_without_changing_extension(self):
        (self.root / 'page.html').write_text('fork page')
        self.commit('add extension')
        self.git('switch', 'upstream')
        (self.root / '_worker.js').write_text('new upstream revision')
        self.commit('upstream update')
        self.git('switch', 'main')
        self.assertEqual(self.inspect()['changed'], [])
        self.assertEqual(self.inspect()['pending'], 1)
        self.git('merge', '--no-edit', 'upstream')
        result = self.inspect()
        self.assertEqual(result['changed'], [])
        self.assertEqual(result['pending'], 0)
        self.assertEqual((self.root / 'page.html').read_text(), 'fork page')


if __name__ == '__main__':
    unittest.main()
