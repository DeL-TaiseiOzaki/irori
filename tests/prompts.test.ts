import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import * as prompts from '../prompts';

// prompts/ is where the words irori gives an agent are found; its README is
// the index. A file or an export the index does not name is one nobody finds.
test('Every prompt file is exported from prompts/index.ts and indexed in its README', async () => {
  const index = await readFile('prompts/index.ts', 'utf8');
  const readme = await readFile('prompts/README.md', 'utf8');
  const files = (await readdir('prompts')).filter(
    (name) => name.endsWith('.ts') && name !== 'index.ts',
  );
  assert.ok(files.length > 0);
  for (const file of files) {
    assert.ok(index.includes(`from './${file.slice(0, -3)}'`), `${file} is not exported`);
    assert.ok(readme.includes(`](${file})`), `${file} is not in prompts/README.md`);
  }
  for (const name of Object.keys(prompts))
    assert.ok(readme.includes(`\`${name}\``), `${name} is not in prompts/README.md`);
});

// Searches skip links, and a CLI also lists the folder's own place: an agent that took the
// two for different folders went on in the wrong one (ADR 019 decision 8). The mark is all
// that keeps a shell command out of a read-only folder.
test("The irori agent hears where each vault's connected folders are and which are read-only", () => {
  const drive = { path: 'contents/Drive', target: '/Users/me/Google Drive/Lab' };
  const team = { path: 'contents/Team', target: '/Users/me/Team' };
  const lab = {
    name: 'Lab',
    agent: 'vault-lab',
    root: '/kb/lab',
    linked: [drive, team],
    readOnly: ['contents/Drive'],
  };
  const notes = { name: 'Notes', agent: 'vault-notes', root: '/kb/notes' };
  const handed = prompts.brainsCommandPreamble([lab, notes]);
  const line = (name: string) => handed.split('\n').find((item) => item.startsWith(`- ${name}:`))!;
  assert.ok(
    line('Lab').endsWith(
      'connected folders "contents/Drive" (on this device "/Users/me/Google Drive/Lab") (read-only), "contents/Team" (on this device "/Users/me/Team")',
    ),
    line('Lab'),
  );
  assert.doesNotMatch(line('Notes'), /connected folders/);
  assert.match(handed, /The place in brackets is that same folder, not another one/);
  assert.match(handed, /\(read-only\) must never be created in, changed, moved or deleted from/);
  // The example is the whole path through the vault, with the final slash `find` needs to
  // look inside a link; a Windows folder is written as every shell there takes it.
  for (const [root, example] of [
    ['/kb/lab', '/kb/lab/contents/Drive/'],
    ['C:\\Users\\me\\irori\\lab', 'C:/Users/me/irori/lab/contents/Drive/'],
  ])
    assert.ok(
      prompts.brainsCommandPreamble([{ ...lab, root }]).includes(`\`find "${example}"\``),
      root,
    );
  assert.doesNotMatch(prompts.brainsCommandPreamble([notes]), /connected folders|read-only/);
});

// ADR 039: AGENTS.md says where the rest of the Schema is, the introduction what irori knows.
test("A vault agent is told its vault's own folders and names for each layer, whether it has an AGENTS.md, and its work folder", () => {
  const layouts = [
    {
      layout: 'folders and a name of its own, and a work folder',
      vault: {
        contents: ['contents', 'refs'],
        knowledge: 'wiki',
        labels: { contents: '資料' },
        instructions: true,
        work: { folder: '.irori/work/', days: 7 },
      },
      schema: "AGENTS.md is this vault's instructions",
      knowledge: '- Knowledge: "wiki/" and every other file',
      contents: '- Contents (shown as "資料"): "contents/", "refs/".',
      work: 'Work folder: ".irori/work/".',
    },
    {
      layout: "knowledge at the vault's root, and no AGENTS.md",
      vault: { contents: ['contents'], knowledge: '.', instructions: false },
      schema: 'this vault has no AGENTS.md yet',
      knowledge: "- Knowledge: the vault's root: every file",
      contents: '- Contents: "contents/".',
    },
    {
      layout: 'nothing declared',
      vault: { contents: [], instructions: true },
      schema: "AGENTS.md is this vault's instructions",
      knowledge: '- Knowledge: "Knowledge_Base/" and every other file',
      contents: '- Contents: no folder yet.',
    },
  ];
  for (const { layout, vault, schema, knowledge, contents, work } of layouts) {
    const text = prompts.vaultIntro({ name: 'Lab', ...vault }, false);
    for (const told of [`- Schema: ${schema}`, knowledge, contents, ...(work ? [work] : [])])
      assert.ok(text.includes(`\n${told}`), `${layout}: ${told}\n${text}`);
    if (!work) assert.doesNotMatch(text, /Work folder/, layout);
  }
});

test('Each agent is told its work folder and when that is deleted, and the irori agent its center or to ask for a destination', () => {
  const folder = '/work/one';
  const workspace = prompts.sessionWork(folder, 7);
  const centered = prompts.sessionWork(folder, 7, { name: 'Team "A"', root: '/team/a' });
  for (const words of [workspace, centered, prompts.workFolder(folder, 7)]) {
    assert.match(words, /Work folder: "\/work\/one"/);
    assert.match(words, /deletes it after 7 days of inactivity/);
    assert.match(words, /`irori destination <file in the work folder> <path in the vault>`/);
  }
  assert.match(prompts.workFolder(folder, 1), /after one day of inactivity/);
  assert.ok(centered.includes('centers on "Team \\"A\\"" at "/team/a"'), centered);
  assert.doesNotMatch(centered, /ask which vault/);
  assert.match(workspace, /ask which vault, container or corpus to use/);
  assert.doesNotMatch(workspace, /centers on/);
  // It works outside its own folder, so its Schema is named by the variable irori sets.
  for (const words of [workspace, centered]) assert.match(words, /IRORI_SCHEMA_ROOT/);
});

// irori reads its own words back: a view shows the vault agent's part alone (ADR 114).
test("A sub-session's report is taken apart into irori's words and the vault agent's, however it ended", () => {
  for (const [end, said, read, how] of [
    ['reported', 'Done.\n\nTwo notes.', 'Done.\n\nTwo notes.', /It finished\./],
    ['reported', '', 'The vault agent finished without a report.', /It finished\./],
    [
      'failed',
      'Provider error',
      'Provider error',
      /It did not finish: hand the task again only if/,
    ],
    ['stopped', ' ', 'There is no report.', /do not hand that task again unless they ask/],
  ] as const) {
    const message = prompts.subSessionReport('Lab', 'Tidy the inbox.', end, said);
    const parts = prompts.reportParts(message);
    assert.ok(parts, `${end}: ${message}`);
    assert.equal(parts.report, read, end);
    assert.equal(parts.preamble + parts.report, message);
    assert.match(parts.preamble, how);
    // A person who quotes one still wrote the message.
    assert.equal(prompts.reportParts(`Please read:\n\n${message}`), undefined, end);
  }
});

test("A routine's step is told to wait for the vaults it hands work, and a person's turn to end without waiting", () => {
  const brains = [{ name: 'Lab', agent: 'vault-lab', root: '/kb/lab' }];
  const waits = /waits until it finishes, however long that takes, and prints its report/;
  const goesOn = /answers at once, without the report\..*do not wait or look for it/;
  const person = prompts.brainsCommandPreamble(brains);
  assert.match(person, goesOn);
  assert.doesNotMatch(person, waits);
  const step = prompts.brainsCommandPreamble(brains, [], undefined, true);
  assert.match(step, waits);
  assert.doesNotMatch(step, goesOn);
});

// Both once said that only some CLIs hand work this way (#324).
test('The command says that irori call hands work on any CLI, and only to the vaults of the request', () => {
  const help = prompts.iroriCommandHelp('/kb');
  assert.match(help.slice(help.indexOf('irori call'), help.indexOf('irori ls')), /on any CLI/);
  assert.match(prompts.callRefused(false), /handed to this request/);
});
