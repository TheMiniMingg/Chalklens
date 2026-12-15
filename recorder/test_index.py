"""Check the Mac review CLI without reading a real recording."""
import subprocess
import tempfile
import unittest
from pathlib import Path

TOOL=Path(__file__).resolve().parents[1]/'build/index-review'

class ReviewCLI(unittest.TestCase):
    def test_rejects_bad_arguments_without_crashing(self):
        for args in [[],['x.partial.mp4'],['x.mp4','nan'],['x.mp4','inf'],
                     ['x.mp4','0'],['x.mp4','--foo'],['x.mp4','--output']]:
            result=subprocess.run([TOOL,*args],capture_output=True)
            self.assertEqual(result.returncode,2,args)

    def test_ocr_flag_and_output_protection(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            video=root/'test.mp4'
            video.write_bytes(b'invalid')
            result=subprocess.run([TOOL,video,'--ocr'],capture_output=True)
            self.assertEqual(result.returncode,1)
            self.assertFalse((root/'test').exists())
            (root/'test').mkdir()
            result=subprocess.run([TOOL,video,'--ocr','1.5'],capture_output=True)
            self.assertEqual(result.returncode,1)
            self.assertIn(b'already exists',result.stderr)
