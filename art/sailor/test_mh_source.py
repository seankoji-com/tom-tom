"""Checks that a download only reaches the input cache once its pinned hash has been verified.

  python3 art/sailor/test_mh_source.py
"""
import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import mh_source

BODY = b'v 0 0 0\n' * 4096
PINNED = hashlib.sha256(BODY).hexdigest()


class Response:
    """The part of an HTTP response fetch() reads."""

    def __init__(self, body, status=200):
        self.body = body
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def read(self):
        return self.body


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.cache = tempfile.TemporaryDirectory()
        self.addCleanup(self.cache.cleanup)
        patches = [
            mock.patch.object(mh_source, 'INPUT_DIR', Path(self.cache.name)),
            mock.patch.dict(mh_source.INPUT_FILES, {'probe.obj': ('probe.obj', 'test input', PINNED)}),
        ]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)

    def cached(self):
        return sorted(entry.name for entry in Path(self.cache.name).iterdir())

    def test_a_response_cut_short_without_an_error_is_never_cached(self):
        # The proxy closes the connection early on every attempt; read() returns what arrived, with no error.
        with mock.patch.object(mh_source.urllib.request, 'urlopen', return_value=Response(BODY[:1000])) as opened:
            with self.assertRaisesRegex(RuntimeError, 'pinned hash'):
                mh_source.fetch('probe.obj')
        self.assertEqual(opened.call_count, 6)
        self.assertEqual(self.cached(), [])

    def test_a_truncated_download_is_fetched_again_and_the_whole_file_cached(self):
        replies = [Response(BODY[:1000]), Response(BODY)]
        with mock.patch.object(mh_source.urllib.request, 'urlopen', side_effect=replies) as opened:
            path = mh_source.fetch('probe.obj')
        self.assertEqual(opened.call_count, 2)
        # The second request starts again from the first byte, not from where the bad body stopped.
        self.assertIsNone(opened.call_args_list[1].args[0].get_header('Range'))
        self.assertEqual(path.read_bytes(), BODY)
        self.assertEqual(self.cached(), ['probe.obj'])
        self.assertEqual(mh_source.read_bytes('probe.obj'), BODY)

    def test_a_failed_write_leaves_no_partial_file_behind(self):
        with mock.patch.object(mh_source.urllib.request, 'urlopen', return_value=Response(BODY)):
            with mock.patch.object(mh_source.os, 'replace', side_effect=OSError('disk full')):
                with self.assertRaises(OSError):
                    mh_source.fetch('probe.obj')
        self.assertEqual(self.cached(), [])


if __name__ == '__main__':
    unittest.main()
