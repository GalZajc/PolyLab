"""Naredi vse slike za poročilo: požene račune s kodo programa, nariše 2D slike in pokliče Mathematico za 3D slike.

Zagon iz mape projekta:  python Poročilo/slike.py
Parametri so v parametri.json. Vsak zagon shrani parametre, rezultate in slike v OUTPUT, slike pa še v Images projekta.
"""
import csv
import json
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import matplotlib

matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np

LINE = 0.8  #LINETHICKNESS
DOT = 9.0   #DOT SIZE
RED, BLUE, GRAY, FACE = '#dc2626', '#1d4ed8', '#6b7280', '#fde68a'

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
IMAGES = PROJECT / 'Images'

plt.rcParams.update({'font.family': 'sans-serif', 'font.sans-serif': ['Arial', 'DejaVu Sans'], 'mathtext.fontset': 'stixsans', 'font.size': 9,
                     'lines.linewidth': LINE, 'axes.linewidth': 0.7 * LINE, 'xtick.major.width': 0.7 * LINE, 'ytick.major.width': 0.7 * LINE, 'savefig.dpi': 300})


def save(fig, folder, name):
    fig.savefig(folder / f'{name}.png', bbox_inches='tight', pad_inches=0.03)
    plt.close(fig)


def direction(angle):
    return np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))])


def draw_ring(folder):
    """Drevo ploskev (z rezom) in sklenjen krog ploskev."""
    fig, axes = plt.subplots(1, 2, figsize=(6.6, 3.1))
    for ax, is_cut in zip(axes, (True, False)):
        for k in range(6):
            p, q = direction(60 * k), direction(60 * k + 60)
            ax.fill(*np.transpose([[0, 0], p, q]), color=FACE, lw=0)
            ax.plot(*np.transpose([p, q]), color='black')
            ax.text(*(0.66 * direction(60 * k + 30)), f'$F_{k if k else 0}$', ha='center', va='center')
        for k in range(6):
            p = direction(60 * k)
            if is_cut and k == 0:
                ax.plot(*np.transpose([[0, 0], p]), color='white', lw=4 * LINE)
                ax.plot(*np.transpose([[0, 0], p]), color='black', ls=(0, (4, 3)))
                ax.text(*(1.12 * p), 'rez', va='center')
                continue
            ax.plot(*np.transpose([[0, 0], p]), color=RED, lw=2 * LINE)
            label = k if k else 6
            ax.text(*((1.14 if k % 3 else 1.1) * p), rf'$\alpha_{label}$', color=RED, ha='center' if k % 3 else ('left' if k == 0 else 'right'), va='center')
            if not is_cut:
                ax.annotate('', 0.5 * p, (0, 0), arrowprops={'arrowstyle': '-|>', 'color': BLUE, 'lw': 1.5 * LINE, 'shrinkA': 0, 'shrinkB': 0, 'mutation_scale': 8})
                ax.text(*(0.5 * direction(60 * k + 15)), rf'$\mathbf{{u}}_{label}$', color=BLUE, ha='center', va='center', fontsize=8)
        ax.plot(0, 0, 'o', color='black', ms=np.sqrt(DOT))
        ax.set_title('(a) z rezom: vsak pregib zase' if is_cut else '(b) brez reza: sklenjen krog', fontsize=9, pad=9)
        ax.set_aspect('equal')
        ax.axis('off')
        ax.set_xlim(-1.35, 1.4)
    save(fig, folder, 'krog')


def draw_crossing(folder, results):
    """Ravno stanje kot križišče: štirje kvadrati in izmenično gubanje šestih trikotnikov."""
    fig, (left, right) = plt.subplots(1, 2, figsize=(6.6, 3.1), layout='constrained')
    for ax in (left, right):
        ax.axhline(0, color=GRAY, lw=0.4 * LINE)
        ax.axvline(0, color=GRAY, lw=0.4 * LINE)
        ax.set_aspect('equal')
        ax.set_xticks(range(-180, 181, 90))
        ax.set_yticks(range(-180, 181, 90))
        ax.set_xlim(-180, 180)
        ax.set_ylim(-180, 180)
    left.plot([-180, 180], [0, 0], color=RED, lw=2 * LINE)
    left.plot([0, 0], [-180, 180], color=BLUE, lw=2 * LINE)
    left.set_xlabel(r'$\alpha_1=\alpha_3\ [^\circ]$')
    left.set_ylabel(r'$\alpha_2=\alpha_4\ [^\circ]$')
    left.set_title('(a) štirje kvadrati', fontsize=9)
    a = np.linspace(-179.9, 179.9, 2001)
    for factor, color, label in ((2 - np.sqrt(3), RED, r'$2-\sqrt{3}$'), (2 + np.sqrt(3), BLUE, r'$2+\sqrt{3}$')):
        b = 4 * np.degrees(np.arctan(factor * np.tan(np.radians(a / 4))))
        b = (b + 180) % 360 - 180
        b[np.abs(np.diff(b, prepend=b[0])) > 90] = np.nan
        right.plot(a, b, color=color, label=f'faktor {label}')
    points = np.array([(p['a'], p['b']) for p in results['izmenicno']])
    right.scatter(*points.T, s=DOT, color='black', zorder=3, label='program')
    right.set_xlabel(r'$a\ [^\circ]$')
    right.set_ylabel(r'$b\ [^\circ]$')
    right.set_title(r'(b) šest trikotnikov, koti $a$, $-b$, $a$, $-b$, $a$, $-b$', fontsize=9)
    right.legend(fontsize=7, loc='lower left', frameon=False)
    for ax in (left, right):
        ax.plot(0, 0, 'o', color='white', mec='black', mew=LINE, ms=1.6 * np.sqrt(DOT), zorder=4)
    save(fig, folder, 'krizisce')


def draw_border(folder):
    """Trikotna mreža s polmerom 3: notranja in robna oglišča."""
    r = 3
    at = lambda i, j: (i + j / 2, j * np.sqrt(3) / 2)
    inside = lambda i, j: max(abs(i), abs(j), abs(i + j)) <= r
    points = [(i, j) for i in range(-r, r + 1) for j in range(-r, r + 1) if inside(i, j)]
    border = [p for p in points if max(abs(p[0]), abs(p[1]), abs(sum(p))) == r]
    fig, ax = plt.subplots(figsize=(3.2, 2.9))
    for i, j in points:
        for di, dj in ((1, 0), (0, 1), (1, -1)):
            if inside(i + di, j + dj):
                is_edge = (i, j) in border and (i + di, j + dj) in border and max(abs(2 * i + di), abs(2 * j + dj), abs(2 * i + di + 2 * j + dj)) == 2 * r
                ax.plot(*np.transpose([at(i, j), at(i + di, j + dj)]), color='black' if is_edge else GRAY, lw=1.6 * LINE if is_edge else 0.8 * LINE, zorder=1)
    inner = [p for p in points if p not in border]
    ax.scatter(*np.transpose([at(*p) for p in inner]), s=2 * DOT, color=RED, zorder=2, label=rf'notranja: $V_n={len(inner)}$')
    ax.scatter(*np.transpose([at(*p) for p in border]), s=2 * DOT, color=BLUE, zorder=2, label=rf'robna: $V_r={len(border)}$')
    ax.legend(fontsize=8, loc='upper center', bbox_to_anchor=(0.5, 0.0), ncols=2, frameon=False)
    ax.set_aspect('equal')
    ax.axis('off')
    save(fig, folder, 'rob')


def draw_convergence(folder, results):
    fig, ax = plt.subplots(figsize=(4.6, 2.7), layout='constrained')
    for key, color, label in (('obicajno', RED, 'zgubana mreža 54 trikotnikov'), ('ravno', BLUE, 'štirje kvadrati, nazaj v ravno stanje')):
        errors = results['konvergenca'][key]
        ax.semilogy(range(len(errors)), errors, 'o-', color=color, ms=np.sqrt(DOT), label=label)
    ax.set_xlabel(r'korak $k$')
    ax.set_ylabel(r'največja vrzel $\|\mathbf{g}\|_\infty$')
    ax.legend(fontsize=8, frameon=False)
    ax.set_ylim(1e-17, 1)
    save(fig, folder, 'konvergenca')


def draw_flip(folder):
    """Preskok: del mnogokotnika se prezrcali čez zveznico krajišč."""
    points = {'A': (0, 0), 'B': (0.55, 0.75), 'C': (1.9, 0.35), 'D': (2.1, -0.75), 'E': (0.6, -0.95)}
    a, b, c = (np.array(points[name]) for name in 'ABC')
    along = (c - a) / np.linalg.norm(c - a)
    mirrored = 2 * (a + along * np.dot(b - a, along)) - b
    fig, ax = plt.subplots(figsize=(3.6, 2.5))
    ax.plot(*np.transpose([points[name] for name in 'CDEA']), color='black')
    ax.plot(*np.transpose([a, b, c]), color=RED, lw=1.6 * LINE)
    ax.plot(*np.transpose([a, mirrored, c]), color=BLUE, lw=1.6 * LINE)
    ax.plot(*np.transpose([a, c]), color=GRAY, ls=(0, (4, 3)))
    ax.annotate('', mirrored, b, arrowprops={'arrowstyle': '-|>', 'color': GRAY, 'lw': LINE, 'shrinkA': 6, 'shrinkB': 6, 'mutation_scale': 8})
    for name, shift in (('A', (-0.13, 0)), ('B', (0, 0.12)), ('C', (0.13, 0.05)), ('D', (0.12, -0.05)), ('E', (-0.05, -0.13))):
        ax.plot(*points[name], 'o', color='black', ms=np.sqrt(DOT))
        ax.text(*(np.array(points[name]) + shift), f'${name}$', ha='center', va='center')
    ax.plot(*mirrored, 'o', color=BLUE, ms=np.sqrt(DOT))
    ax.text(*(mirrored + (0.03, -0.14)), "$B'$", ha='center', va='center', color=BLUE)
    ax.set_aspect('equal')
    ax.axis('off')
    save(fig, folder, 'preskok')


def run_experiments(folder, build):
    """Požene naključne poskuse v kosih, več hkrati, in vrne vrstice z rezultati."""
    parameters = json.loads((folder / 'parametri.json').read_text(encoding='utf-8'))
    script = build('poskusi')
    pieces = []
    for size in parameters['zgubane']:
        step = max(1, 8 // size['polmer'] ** 2 * 2)
        pieces += [('zgubane', size['polmer'], n, min(n + step, size['poskusov'])) for n in range(0, size['poskusov'], step)]
    pieces.sort(key=lambda piece: -piece[1])  # najdaljši najprej
    magnets = parameters['magneti']
    pieces += [(kind, magnets['polmer'], 0, magnets['poskusov']) for kind in ('navaden', 'oglisci', 'robova')]

    def run(piece):
        output = subprocess.run([shutil.which('node'), script, folder / 'parametri.json', *map(str, piece)], check=True, cwd=PROJECT, capture_output=True, text=True, encoding='utf-8').stdout
        return [json.loads(line) for line in output.splitlines()]

    rows = []
    with ThreadPoolExecutor(parameters['hkrati']) as pool:
        for done, found in enumerate(pool.map(run, pieces), 1):
            rows += found
            print(f'\rposkusi: {done}/{len(pieces)}', end='', flush=True)
    print()
    script.unlink()
    rows.sort(key=lambda row: (row['poskus'], row['trikotnikov'], row['stevilka']))
    crumpled = [row for row in rows if row['poskus'] == 'zgubane']
    write_csv(folder / 'zgubane.csv', crumpled)
    write_csv(folder / 'magneti.csv', [row for row in rows if row['poskus'] != 'zgubane'])
    for count in sorted({row['trikotnikov'] for row in crumpled}):
        group = [row for row in crumpled if row['trikotnikov'] == count]
        print(f"{count} trikotnikov: vsi koti v {sum(row['brez_oblike'] == 0 for row in group)}/{len(group)}, brez oblike {sum(row['brez_oblike'] for row in group)}/{sum(row['kotov'] for row in group)} vpisov, "
              f"srednji čas {np.median([row['srednji_ms'] for row in group]):.0f} ms, najdaljši {max(row['najdaljsi_ms'] for row in group)} ms")
    for kind in ('navaden', 'oglisci', 'robova'):
        group = [row for row in rows if row['poskus'] == kind]
        print(f"magnet {kind}: {sum(row['oblik'] > 0 for row in group)}/{len(group)} najdenih, strganih {sum(row['strganih'] for row in group)}, največja razdalja {max(row['najvecja_razdalja'] for row in group):.1e}, "
              f"brez krogov bi strgal {sum(row['navadni_bi_strgal'] for row in group)}, srednji čas {np.median([row['ms'] for row in group]):.0f} ms")


def write_csv(path, rows):
    with path.open('w', newline='', encoding='utf-8') as file:
        writer = csv.DictWriter(file, fieldnames=rows[0].keys())
        writer.writeheader()
        writer.writerows(rows)


def main():
    folder = HERE / 'OUTPUT' / f'slike_{datetime.now():%Y-%m-%d_%H-%M-%S}'
    folder.mkdir(parents=True)
    IMAGES.mkdir(exist_ok=True)
    shutil.copy(HERE / 'parametri.json', folder)
    node = shutil.which('node')

    def build(name):
        script = folder / f'{name}.mjs'
        subprocess.run([node, PROJECT / 'node_modules/esbuild/bin/esbuild', HERE / f'{name}.ts', '--bundle', '--platform=node', '--format=esm', '--external:three', f'--outfile={script}', '--log-level=warning'], check=True, cwd=PROJECT)
        return script

    script = build('izracun')
    subprocess.run([node, script, folder / 'parametri.json', folder], check=True, cwd=PROJECT)
    script.unlink()
    results = json.loads((folder / 'rezultati.json').read_text(encoding='utf-8'))
    write_csv(folder / 'stopnje.csv', results['stopnje'])
    write_csv(folder / 'izmenicno.csv', results['izmenicno'])
    write_csv(folder / 'casi.csv', results['casi'])
    draw_ring(folder)
    draw_crossing(folder, results)
    draw_border(folder)
    draw_convergence(folder, results)
    draw_flip(folder)
    subprocess.run([shutil.which('wolframscript'), '-file', '../../slike3D.wl'], check=True, cwd=folder)
    for picture in folder.glob('*.png'):
        shutil.copy(picture, IMAGES)
    run_experiments(folder, build)
    print(folder)


if __name__ == '__main__':
    main()
