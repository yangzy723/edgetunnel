#!/usr/bin/env python3
"""Compatibility entry for existing Pages settings. Use python3 build.py instead."""
import runpy
from pathlib import Path

if __name__ == '__main__':
    runpy.run_path(str(Path(__file__).resolve().parents[1] / 'build.py'), run_name='__main__')
