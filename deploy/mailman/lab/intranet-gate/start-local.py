"""Test entry point for a temporary socket; never installed in the app image."""
from pathlib import Path
import runpy
import sys

entry = Path(__file__).resolve().parent.parent / 'interactive' / 'socket-server.py'
sys.path.insert(0, str(entry.parent))
runpy.run_path(str(entry))['serve'](Path(sys.argv[1]))
