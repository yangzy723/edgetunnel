#!/usr/bin/env python3
"""Build all site applications for Cloudflare Pages."""
import argparse
import hashlib
import json
import runpy
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PAGES = ROOT / 'pages'


def inline_asset(html, tag, content, wrapper):
    if html.count(tag) != 1:
        raise ValueError('Expected one asset reference: ' + tag)
    return html.replace(tag, f'<{wrapper}>\n{content}</{wrapper}>')


def page_source(folder, script_tag, script=None):
    html = (folder / 'index.html').read_text(encoding='utf-8')
    html = inline_asset(html, f'<link rel="stylesheet" href="/{folder.name}/styles.css">',
                        (folder / 'styles.css').read_text(encoding='utf-8'), 'style')
    return inline_asset(html, script_tag, script if script is not None else
                        (folder / 'app.js').read_text(encoding='utf-8'), 'script')


def write_page(modules, name, html):
    symbol = name.upper()
    etag = f'"{name}-page-' + hashlib.sha256(html.encode('utf-8')).hexdigest()[:24] + '"'
    filename = name + '-page.js'
    (modules / filename).write_text(
        f'export const {symbol}_HTML = ' + json.dumps(html, ensure_ascii=False) + ';\n' +
        f'export const {symbol}_ETAG = ' + json.dumps(etag) + ';\n', encoding='utf-8')


def build(mode='combined', output=None):
    if mode not in ('combined', 'standalone'):
        raise ValueError('Unknown build mode: ' + mode)
    target = Path(output).resolve() if output else ROOT / 'dist' / mode
    sources = [ROOT / name for name in ('pages', 'eat', 'draw', 'music', 'stock-game', '.git', '.github')]
    if target == ROOT or target in ROOT.parents or any(
            target == source or source in target.parents for source in sources):
        raise ValueError('Use an output directory outside the application source directories')
    modules = target / '_worker.js'
    draw = ROOT / 'draw'
    build_music = runpy.run_path(str(ROOT / 'music' / 'build.py'))['build_music']
    # Read and validate source files before replacing an existing Worker bundle.
    eat_html = page_source(ROOT / 'eat', '<script src="/eat/app.js"></script>')
    draw_script = (draw / 'model.js').read_text(encoding='utf-8').replace('export ', '') + '\n' + \
        (draw / 'app.js').read_text(encoding='utf-8').replace("import { validateDrawConfig } from './model.js';\n", '')
    draw_html = page_source(draw, '<script type="module" src="/draw/app.js"></script>', draw_script)
    photos = {}
    for source in sorted((draw / 'images').iterdir()):
        if source.suffix.lower() in ('.jpg', '.png', '.webp'):
            content = source.read_bytes()
            filename = f'{source.stem}.{hashlib.sha256(content).hexdigest()[:12]}{source.suffix}'
            photos[source.name] = (filename, content)
            draw_html = draw_html.replace("file:'" + source.name + "'", "file:'" + filename + "'")
            draw_html = draw_html.replace('/draw/images/' + source.name, '/draw/images/' + filename)
    worker_files = {
        'router.js': PAGES / 'router.js',
        'eat-api.js': ROOT / 'eat' / 'api.js',
        'draw-api.js': draw / 'api.js',
        'draw-model.js': draw / 'model.js',
        'stock-api.js': ROOT / 'stock-game' / 'src' / 'api.js',
        'stock-scenario.js': ROOT / 'stock-game' / 'src' / 'scenario.js',
        'stock-demo-scenario.js': ROOT / 'stock-game' / 'src' / 'demo-scenario.js',
        'stock-timeline.js': ROOT / 'stock-game' / 'src' / 'timeline.js',
    }
    if mode == 'combined':
        worker_files.update({'upstream.js': ROOT / '_worker.js', 'index.js': PAGES / 'combined.js'})
    content = {name: source.read_bytes() for name, source in worker_files.items()}
    content['draw-api.js'] = content['draw-api.js'].replace(b"'./model.js'", b"'./draw-model.js'")
    content['stock-api.js'] = content['stock-api.js'].replace(b'"./scenario.js"', b'"./stock-scenario.js"').replace(b'"./timeline.js"', b'"./stock-timeline.js"')
    content['stock-scenario.js'] = content['stock-scenario.js'].replace(b'"./demo-scenario.js"', b'"./stock-demo-scenario.js"')
    stock_html = (ROOT / 'stock-game' / 'public' / 'index.html').read_text(encoding='utf-8')
    photo_output = target / 'draw' / 'images'
    stock_output = target / 'stock'
    if any(path.is_symlink() for path in (modules, photo_output, photo_output.parent, stock_output)):
        raise ValueError('Refusing to replace symlinked build output')
    if modules.exists():
        if not modules.is_dir():
            raise ValueError('Output contains an existing _worker.js file; use a fresh directory')
        shutil.rmtree(modules)
    modules.mkdir(parents=True)
    for name, value in content.items():
        (modules / name).write_bytes(value)
    if mode == 'standalone':
        (modules / 'index.js').write_text("export { default } from './router.js';\n", encoding='utf-8')
    write_page(modules, 'eat', eat_html)
    write_page(modules, 'draw', draw_html)
    write_page(modules, 'stock', stock_html)
    if stock_output.exists():
        shutil.rmtree(stock_output)
    shutil.copytree(ROOT / 'stock-game' / 'public', stock_output,
                    ignore=shutil.ignore_patterns('index.html', '_headers'))
    if photo_output.exists():
        shutil.rmtree(photo_output)
    photo_output.mkdir(parents=True)
    for filename, value in photos.values():
        (photo_output / filename).write_bytes(value)
    build_music(target)
    static_paths = ['/draw/images/*', '/music', '/music/*']
    (target / '_routes.json').write_text(json.dumps({'version': 1, 'include': ['/*'], 'exclude': static_paths}) + '\n')
    (target / '_headers').write_text(''.join(path + '\n  Cache-Control: public, max-age=31536000, immutable\n  X-Content-Type-Options: nosniff\n'
                                           for path in ['/draw/images/*', '/music/assets/*']) +
                                    '/stock/*\n  Cache-Control: no-cache\n  X-Content-Type-Options: nosniff\n')
    (target / '404.html').write_text('<!doctype html><meta charset="utf-8"><title>Not found</title><h1>Not found</h1>\n')
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode', choices=['combined', 'standalone'], default='combined',
                        help='Include upstream services (combined, default) or only site apps (standalone)')
    parser.add_argument('--out', type=Path, help='Output directory (default: dist/<mode>)')
    args = parser.parse_args()
    print(f'Built {args.mode}: {build(args.mode, args.out)}')


if __name__ == '__main__':
    main()
