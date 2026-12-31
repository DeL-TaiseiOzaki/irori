import test from 'node:test';
import assert from 'node:assert/strict';
import {
  board,
  mapLayout,
  mapRowSize,
  noteLabel,
  referenceLinks,
  type MapHostArea,
} from '../src/domain/overview';
import type { RunRecord } from '../src/domain/knowledge';

const ids = {
  a: '00000000-0000-4000-8000-00000000000a',
  b: '00000000-0000-4000-8000-00000000000b',
  c: '00000000-0000-4000-8000-00000000000c',
  d: '00000000-0000-4000-8000-00000000000d',
};

test('the map stands the vaults in the workspace’s order, in rows its width has room for, clear of the irori agent', () => {
  const vaults = (count: number, host?: (index: number) => number | undefined) =>
    Array.from({ length: count }, (_, index) => {
      const at = host?.(index);
      return {
        scopeId: `vault-${index}`,
        host: at === undefined ? undefined : { id: `host-${at}`, name: `h${at}` },
      };
    });
  const cases: {
    name: string;
    spaces: ReturnType<typeof vaults>;
    hearth: boolean;
    /** The map's width in pixels; without it, a row takes as many as it ever does. */
    width?: number;
    rows: number[];
  }[] = [
    { name: 'no vault', spaces: [], hearth: false, rows: [] },
    { name: 'a full row', spaces: vaults(4), hearth: false, rows: [4] },
    { name: 'a second row', spaces: vaults(6), hearth: false, rows: [4, 2] },
    { name: 'beside the agent', spaces: vaults(6), hearth: true, rows: [4, 2] },
    // The narrowest window's map, the default window's beside the irori agent, a wide one's.
    { name: 'narrowest', spaces: vaults(4), hearth: true, width: 355, rows: [1, 1, 1, 1] },
    { name: 'narrow', spaces: vaults(4), hearth: true, width: 560, rows: [2, 2] },
    { name: 'default', spaces: vaults(4), hearth: true, width: 720, rows: [3, 1] },
    // Names of two vaults would touch at the first width, and just do not at the second.
    { name: 'too narrow for two', spaces: vaults(4), hearth: true, width: 450, rows: [1, 1, 1, 1] },
    { name: 'enough for four', spaces: vaults(4), hearth: false, width: 560, rows: [4] },
    { name: 'wide', spaces: vaults(4), hearth: true, width: 1200, rows: [4] },
    { name: 'not measured yet', spaces: vaults(2), hearth: true, width: 0, rows: [1, 1] },
    // This device's vaults and those of four hosts, two rows of the one and one of each other.
    {
      name: 'many vaults and hosts',
      spaces: vaults(24, (index) => (index % 3 ? index % 6 : undefined)),
      hearth: true,
      rows: [4, 4, 4, 4, 4, 4],
    },
  ];
  for (const { name, spaces, hearth, width, rows } of cases) {
    const rowSize = width === undefined ? undefined : mapRowSize(width, { hearth });
    const { nodes, hosts, hearth: agent } = mapLayout(spaces, { hearth, rowSize });
    const ys = [...new Set(nodes.map((node) => node.y))];
    assert.deepEqual(
      ys.map((y) => nodes.filter((node) => node.y === y).length),
      rows,
      name,
    );
    // Read row by row from the left, the vaults are in the workspace's order, host by host.
    const read = [...nodes].sort((one, other) => one.y - other.y || one.x - other.x);
    const groups = [undefined, ...hosts.map((area) => area.host.id)];
    assert.deepEqual(
      read.map((node) => node.scopeId),
      groups.flatMap((id) =>
        spaces.filter((space) => space.host?.id === id).map((space) => space.scopeId),
      ),
      name,
    );
    assert.equal(!!agent, hearth, name);
    for (const node of nodes) {
      assert.ok(node.x > 0 && node.x < board.width, name);
      assert.ok(node.y > 0 && node.y < board.height, name);
      if (agent) assert.ok(node.x > agent.x + 150, name);
    }
    for (const area of hosts)
      assert.ok(area.y > 0 && area.y + area.height < board.height, `${name}: ${area.host.name}`);
    // Two vaults of a row stand far enough apart on screen for their names.
    if (width)
      for (const [index, node] of read.slice(1).entries())
        if (node.y === read[index].y)
          assert.ok(((node.x - read[index].x) * width) / board.width >= 112, name);
  }
});

const inside = (node: { x: number; y: number }, area: MapHostArea) =>
  node.x > area.x &&
  node.x < area.x + area.width &&
  node.y > area.y &&
  node.y < area.y + area.height;

test('the vaults of each SSH host keep to an area of their own, below this device’s', () => {
  const lab = { id: '00000000-0000-4000-8000-0000000000f1', name: 'lab' };
  const gpu = { id: '00000000-0000-4000-8000-0000000000f2', name: 'gpu' };
  const spaces = [
    { scopeId: ids.a, host: lab },
    { scopeId: ids.b },
    { scopeId: ids.c, host: gpu },
    { scopeId: ids.d, host: lab },
  ];
  for (const hearth of [false, true]) {
    const layout = mapLayout(spaces, { hearth });
    const at = (id: string) => layout.nodes.find((node) => node.scopeId === id)!;
    // One area per host, in the order of the host's first vault in the workspace.
    assert.deepEqual(
      layout.hosts.map((area) => area.host),
      [lab, gpu],
    );
    const [labArea, gpuArea] = layout.hosts;
    // A host's vaults are inside its area, in the workspace's order; this device's are in none.
    assert.ok(inside(at(ids.a), labArea) && inside(at(ids.d), labArea));
    assert.ok(at(ids.a).x < at(ids.d).x);
    assert.ok(inside(at(ids.c), gpuArea) && !inside(at(ids.c), labArea));
    assert.ok(layout.hosts.every((area) => !inside(at(ids.b), area)));
    // This device's vaults come first, and the areas do not overlap.
    assert.ok(at(ids.b).y < labArea.y);
    assert.ok(labArea.y + labArea.height < gpuArea.y);
    for (const area of layout.hosts) {
      assert.ok(area.x > 0 && area.x + area.width < board.width);
      assert.ok(area.y > 0 && area.y + area.height < board.height);
      // The host's name has room above its vaults' row.
      assert.ok(
        layout.nodes
          .filter((node) => inside(node, area))
          .every((node) => node.y - area.y >= layout.rowStep / 2 + 20),
      );
      if (layout.hearth) assert.ok(area.x > layout.hearth.x + 150);
    }
  }
});

function run(scopeId: string, createdAt: string, sources: [string, string][]): RunRecord {
  return {
    id: crypto.randomUUID(),
    scopeId,
    agent: 'codex',
    createdAt,
    sources: sources.map(([scope, path]) => ({
      scopeId: scope,
      path,
      id: crypto.randomUUID(),
      hash: 'a'.repeat(64),
      size: 1,
      capturedAt: createdAt,
    })),
  };
}

test('a line joins brains whose AI read another brain’s notes, named by the latest note', () => {
  const links = referenceLinks(
    {
      [ids.a]: [
        run(ids.a, '2026-09-20T00:00:00.000Z', [
          [ids.b, 'Knowledge_Base/old.md'],
          [ids.a, 'Knowledge_Base/own.md'],
        ]),
        run(ids.a, '2026-09-24T00:00:00.000Z', [[ids.b, 'Knowledge_Base/競合調査.md']]),
        run(ids.a, '2026-09-22T00:00:00.000Z', [[ids.b, 'Knowledge_Base/old.md']]),
      ],
      // A brain outside the workspace draws nothing.
      [ids.c]: [run(ids.c, '2026-09-24T00:00:00.000Z', [[ids.d, 'x.md']])],
    },
    [ids.a, ids.b, ids.c],
  );
  assert.deepEqual(links, [
    {
      from: ids.b,
      to: ids.a,
      path: 'Knowledge_Base/競合調査.md',
      notes: 2,
      at: '2026-09-24T00:00:00.000Z',
    },
  ]);
  assert.equal(noteLabel(links[0].path), '競合調査');
});
