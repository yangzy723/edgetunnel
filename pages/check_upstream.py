#!/usr/bin/env python3
"""Check that fork extensions leave upstream-owned files unchanged."""
import argparse
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def inspect_upstream(ref='upstream/main', cwd=ROOT):
    def git(*args):
        return subprocess.run(['git', *args], cwd=cwd, check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE).stdout

    # Audit the upstream revision actually merged into this fork. A newer remote
    # tip should report available updates, not mislabel them as local changes.
    base = git('merge-base', 'HEAD', ref).decode().strip()
    paths = git('ls-tree', '-r', '--name-only', '-z', base).split(b'\0')
    # Include staged and unstaged changes. Added files belong to the extension;
    # modifications, renames and deletions of upstream files require attention.
    changed = git('diff', '--no-renames', '--name-only', '--diff-filter=DMT', '-z', base, '--')
    return {
        'base': base,
        'files': sum(bool(path) for path in paths),
        'changed': [path.decode() for path in changed.split(b'\0') if path],
        'pending': int(git('rev-list', '--count', f'{base}..{ref}')),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ref', default='upstream/main', help='Fetched upstream Git reference')
    args = parser.parse_args()
    try:
        result = inspect_upstream(args.ref)
    except subprocess.CalledProcessError as error:
        print('Cannot compare upstream; fetch the upstream branch first.\n' +
              error.stderr.decode().strip(), file=sys.stderr)
        return 2
    if result['changed']:
        print('FAIL: upstream-owned files modified or removed:', file=sys.stderr)
        for path in result['changed']:
            print('  ' + path, file=sys.stderr)
        return 1
    print(f"PASS: {result['files']} upstream files unchanged at {result['base'][:7]}; extensions are additive")
    if result['pending']:
        print(f"Upstream has {result['pending']} unmerged commits; merge and rerun build/tests before pushing")
    else:
        print('Upstream is fully merged')
    return 0


if __name__ == '__main__':
    sys.exit(main())
