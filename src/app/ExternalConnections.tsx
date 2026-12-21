import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Spinner } from '@astryxdesign/core/Spinner';
import { useState, type ReactNode } from 'react';
import {
  agentAccessModes,
  agentIds,
  agentNames,
  type AgentAccess,
  type AgentId,
  type Space,
  type WorkspaceProfile,
} from '../domain/types';
import type { ExternalConnection, ExternalJob, ExternalJobState } from '../domain/external-access';
import { t } from '../domain/i18n';
import { Button } from './controls';
import { ErrorMessage } from './ErrorMessage';
import { shortWhen } from './display';
import { useAction } from './useAction';
import { useResource } from './useResource';

const host = window.irori;

const fileAccessLabels: Record<'none' | 'read' | 'read-write', readonly [string, string]> = {
  none: ['vault 情報の取得のみ', 'Vault information only'],
  read: ['ファイルの閲覧', 'Read saved files'],
  'read-write': ['ファイルの閲覧・Knowledge ノートの編集', 'Read files and edit Knowledge notes'],
};

const jobLabels: Record<ExternalJobState, readonly [string, string]> = {
  accepted: ['受け付け済み', 'Accepted'],
  starting: ['開始しています', 'Starting'],
  running: ['実行中', 'Running'],
  awaiting_user: ['回答待ち', 'Needs your response'],
  cancel_requested: ['停止しています', 'Stopping'],
  succeeded: ['完了', 'Completed'],
  failed: ['失敗', 'Failed'],
  cancelled: ['停止済み', 'Canceled'],
  interrupted: ['中断', 'Interrupted'],
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-block" aria-label={title}>
      <h4>{title}</h4>
      <div className="settings-group">{children}</div>
    </section>
  );
}

function Loading() {
  return (
    <p className="settings-item settings-description" role="status">
      <Spinner size="sm" aria-hidden /> {t('読み込んでいます…', 'Loading…')}
    </p>
  );
}

function ConnectionForm({
  workspaces,
  spaces,
  connections,
  workspaceId,
  onSaved,
  onCancel,
}: {
  workspaces: WorkspaceProfile[];
  spaces: Space[];
  connections: ExternalConnection[];
  workspaceId?: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('default');
  const [label, setLabel] = useState('');
  const [workspace, setWorkspace] = useState(
    workspaces.some((item) => item.id === workspaceId) ? workspaceId! : '',
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [agent, setAgent] = useState<AgentId>('codex');
  const [access, setAccess] = useState<AgentAccess>('default');
  const [fileAccess, setFileAccess] = useState<keyof typeof fileAccessLabels>('none');
  const [allowJobs, setAllowJobs] = useState(false);
  const { busy, error, setError, run } = useAction();
  const current = workspaces.find((item) => item.id === workspace);
  const offered = spaces.filter(
    (space) => !space.host && current?.scopeIds.includes(space.scopeId),
  );
  const chosen = selected.filter((id) => offered.some((space) => space.scopeId === id));

  async function submit() {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name))
      return setError(
        t(
          '接続 ID は英数字で始め、英数字・ハイフン・アンダースコアの 64 文字以内にしてください。',
          'Use a connection ID of up to 64 letters, numbers, hyphens or underscores, starting with a letter or number.',
        ),
      );
    if (!label.trim())
      return setError(t('接続の名前を入力してください。', 'Enter a connection name.'));
    if (!workspace || !chosen.length)
      return setError(
        t('ワークスペースと vault を選んでください。', 'Choose a workspace and a vault.'),
      );
    if (connections.some((item) => item.name === name && !item.revokedAt))
      return setError(
        t(
          'この接続 ID は使われています。別の ID にしてください。',
          'That connection ID is already in use. Choose another.',
        ),
      );
    await run(async () => {
      await host.createExternalConnection({
        name,
        label: label.trim(),
        workspaceId: workspace,
        scopeIds: chosen,
        agent,
        access,
        fileAccess,
        allowJobs,
      });
      onSaved();
    });
  }

  return (
    <form
      aria-label={t('外部ツールの接続を作成', 'Create an external tool connection')}
      className="settings-group"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        void submit();
      }}
    >
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('接続の名前', 'Connection name')}</span>
        <p className="settings-description">
          {t('接続するツールの名前を付けてください。', 'Name the tool using this connection.')}
        </p>
        <input
          aria-label={t('接続の名前', 'Connection name')}
          value={label}
          maxLength={120}
          placeholder="Claude Desktop"
          disabled={busy}
          onChange={(event) => setLabel(event.target.value)}
        />
      </label>
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('接続 ID', 'Connection ID')}</span>
        <p className="settings-description">
          {t(
            'CLI の --connection で指定する名前です。',
            'The name used by the CLI’s --connection option.',
          )}
        </p>
        <input
          aria-label={t('接続 ID', 'Connection ID')}
          className="mono"
          value={name}
          maxLength={64}
          autoCapitalize="off"
          spellCheck={false}
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('ワークスペース', 'Workspace')}</span>
        <select
          aria-label={t('ワークスペース', 'Workspace')}
          value={workspace}
          disabled={busy}
          onChange={(event) => {
            setWorkspace(event.target.value);
            setSelected([]);
          }}
        >
          <option value="">{t('選んでください', 'Choose a workspace')}</option>
          {workspaces.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <div className="settings-item">
        <fieldset className="settings-choices" disabled={busy}>
          <legend>{t('接続先の vault', 'Allowed vaults')}</legend>
          <p className="settings-description">
            {t(
              'この接続で閲覧・編集したり、agent に仕事を依頼したりする vault を選びます。許可する操作は下で選べます。',
              'Choose the vaults this tool can use. Select its file and agent access below.',
            )}
          </p>
          {!workspace ? (
            <p className="settings-note">
              {t('先にワークスペースを選んでください。', 'Choose a workspace first.')}
            </p>
          ) : !offered.length ? (
            <p className="settings-note">
              {t(
                'このワークスペースには、このパソコンの vault がありません。',
                'This workspace has no vault on this computer.',
              )}
            </p>
          ) : (
            <div
              style={{ display: 'grid', gap: 'var(--spacing-2)', marginTop: 'var(--spacing-3)' }}
            >
              {offered.map((space) => (
                <CheckboxInput
                  key={space.scopeId}
                  label={space.name}
                  value={chosen.includes(space.scopeId)}
                  isDisabled={busy}
                  onChange={(checked) =>
                    setSelected(
                      checked
                        ? [...selected, space.scopeId]
                        : selected.filter((id) => id !== space.scopeId),
                    )
                  }
                />
              ))}
            </div>
          )}
        </fieldset>
      </div>
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('ファイルへのアクセス', 'File access')}</span>
        <select
          aria-label={t('ファイルへのアクセス', 'File access')}
          value={fileAccess}
          disabled={busy}
          onChange={(event) => setFileAccess(event.target.value as keyof typeof fileAccessLabels)}
        >
          {Object.entries(fileAccessLabels).map(([mode, labels]) => (
            <option key={mode} value={mode}>
              {t(...labels)}
            </option>
          ))}
        </select>
        <p className="settings-description">
          {t(
            '閲覧を許可すると、選んだ vault の保存済みファイルを読み取れます。隠しファイルは含みません。検索は Knowledge、作成・更新は Knowledge 内の Markdown ノートが対象です。',
            'Reading gives access to saved files in the selected vaults, excluding hidden files. Search covers Knowledge; creating and updating covers Markdown notes in Knowledge.',
          )}
        </p>
      </label>
      <div className="settings-item">
        <CheckboxInput
          label={t('agent への仕事の依頼を許可', 'Allow requests to vault agents')}
          description={t(
            'ファイルへのアクセスとは別に、irori 内の agent に仕事を依頼できるようにします。',
            'Allow tasks to be sent to agents in irori, independently of file access.',
          )}
          value={allowJobs}
          isDisabled={busy}
          onChange={setAllowJobs}
        />
      </div>
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('仕事を実行する CLI', 'CLI that runs jobs')}</span>
        <select
          aria-label={t('仕事を実行する CLI', 'CLI that runs jobs')}
          value={agent}
          disabled={busy || !allowJobs}
          onChange={(event) => setAgent(event.target.value as AgentId)}
        >
          {agentIds.map((id) => (
            <option key={id} value={id}>
              {agentNames[id]}
            </option>
          ))}
        </select>
      </label>
      <label className="settings-item settings-row-text">
        <span className="settings-row-label">{t('仕事のアクセス', 'Job access')}</span>
        <select
          aria-label={t('仕事のアクセス', 'Job access')}
          value={access}
          disabled={busy || !allowJobs}
          onChange={(event) => setAccess(event.target.value as AgentAccess)}
        >
          {agentAccessModes.map((mode) => (
            <option key={mode} value={mode}>
              {mode === 'default'
                ? t('標準（CLI の承認に従う）', 'Standard (the CLI’s approvals)')
                : t('フルアクセス', 'Full access')}
            </option>
          ))}
        </select>
        <p
          className={
            allowJobs && access === 'full-access'
              ? 'settings-note attention'
              : 'settings-description'
          }
        >
          {allowJobs && access === 'full-access'
            ? t(
                '確認を求めず、ユーザー権限で仕事を実行します。CLI は選んだ vault の外にもアクセスできます。',
                'Jobs run with your user permissions without asking. The CLI can also access files outside the selected vaults.',
              )
            : t(
                '実行する CLI の承認と、このパソコンの設定に従います。vault の選択は CLI のファイルアクセスを隔離するものではありません。',
                'Jobs follow the CLI’s approvals and this computer’s settings. Selecting vaults does not isolate the CLI’s filesystem access.',
              )}
        </p>
      </label>
      <div className="settings-item">
        {error && <ErrorMessage text={error} />}
        <div className="settings-row-actions">
          <Button
            label={t('キャンセル', 'Cancel')}
            type="button"
            disabled={busy}
            onClick={onCancel}
          />
          <Button
            label={busy ? t('作成しています…', 'Creating…') : t('接続を作成', 'Create connection')}
            type="submit"
            variant="primary"
            disabled={busy || !chosen.length || !label.trim()}
          />
        </div>
      </div>
    </form>
  );
}

function ConnectionRow({
  connection,
  spaces,
  workspaces,
  onChanged,
}: {
  connection: ExternalConnection;
  spaces: Space[];
  workspaces: WorkspaceProfile[];
  onChanged: () => void;
}) {
  const revoke = useAction({ after: onChanged });
  return (
    <div className="settings-item" data-connection-id={connection.name}>
      <div className="settings-row">
        <div className="settings-row-text" style={{ overflowWrap: 'anywhere' }}>
          <strong className="settings-row-label">{connection.label}</strong>
          <p className="settings-description">
            {connection.revokedAt ? t('失効済み', 'Revoked') : t('接続可能', 'Available')} ·{' '}
            {connection.name} ·{' '}
            {workspaces.find((item) => item.id === connection.workspaceId)?.name ??
              connection.workspaceId}
          </p>
          <p className="settings-description">
            {connection.scopeIds
              .map((id) => spaces.find((space) => space.scopeId === id)?.name ?? id)
              .join(t('、', ', '))}
          </p>
          <p className="settings-description">
            {t(...fileAccessLabels[connection.fileAccess ?? 'none'])}
          </p>
          {connection.allowJobs && (
            <p className="settings-description">
              {agentNames[connection.agent]} ·{' '}
              {connection.access === 'full-access'
                ? t('フルアクセス', 'Full access')
                : t('標準', 'Standard')}
            </p>
          )}
        </div>
        {!connection.revokedAt && (
          <Button
            label={t('接続を失効', 'Revoke connection')}
            variant="destructive"
            disabled={revoke.busy}
            onClick={() => {
              void revoke.run(() => host.revokeExternalConnection(connection.id));
            }}
          />
        )}
      </div>
      {!connection.revokedAt && (
        <>
          <p className="settings-note">
            {t(
              '接続ファイルは、このパソコンの CLI・MCP から使えます。',
              'The connection file is available to the CLI and MCP on this computer.',
            )}
          </p>
          <p className="home-path mono" title={connection.connectionPath}>
            {connection.connectionPath}
          </p>
        </>
      )}
      {revoke.error && <ErrorMessage text={revoke.error} />}
    </div>
  );
}

function JobRow({ job, spaces }: { job: ExternalJob; spaces: Space[] }) {
  return (
    <article className="settings-item" aria-label={`${job.connectionLabel}: ${job.id}`}>
      <strong className="settings-row-label">
        {spaces.find((space) => space.scopeId === job.scopeId)?.name ?? job.scopeId} ·{' '}
        {t(...jobLabels[job.state])}
      </strong>
      <p className="settings-description">
        {job.connectionLabel} · {shortWhen(job.updatedAt)}
      </p>
      <p className="settings-description mono">{job.id}</p>
      {job.attention && (
        <p className="settings-note attention" role="status">
          {t(
            'vault の会話で、許可または質問に回答してください。',
            'Open the vault’s conversation to respond to the permission request or question.',
          )}
        </p>
      )}
      {job.conversationId && (
        <p className="settings-note">
          {t('会話', 'Conversation')}: <code>{job.conversationId}</code>
        </p>
      )}
      <details>
        <summary>{t('依頼を表示', 'Show request')}</summary>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{job.task}</p>
      </details>
      {job.result && (
        <details>
          <summary>{t('結果を表示', 'Show result')}</summary>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{job.result}</pre>
        </details>
      )}
      {job.error && <ErrorMessage text={job.error} />}
    </article>
  );
}

/** The person explicitly grants a local tool access; credentials never reach this view. */
export function ExternalConnectionsSettings({ workspaceId }: { workspaceId?: string }) {
  const [refresh, setRefresh] = useState(0);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(false);
  const catalog = useResource(
    async () => {
      const [workspaces, spaces] = await Promise.all([host.workspaces(), host.spaces()]);
      return { workspaces, spaces };
    },
    [],
    { refresh },
  );
  const connections = useResource(() => host.externalConnections(), [], {
    refresh,
    interval: 2000,
  });
  const jobs = useResource(() => host.externalJobs(), [], { refresh, interval: 2000 });
  const reload = () => setRefresh((value) => value + 1);
  const spaces = catalog.data?.spaces ?? [];
  const workspaces = catalog.data?.workspaces ?? [];
  const recent = [...(jobs.data ?? [])]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 20);

  return (
    <>
      <p className="settings-description">
        {t(
          '同じ端末の CLI や MCP ツールから、irori が管理する vault を使えます。接続ごとにワークスペースと vault、ファイルの閲覧・編集、agent への依頼を選べます。',
          'Use the vaults managed by irori from local CLI and MCP tools. Choose the workspace, vaults, file access and agent access for each connection.',
        )}
      </p>
      <Group title={t('接続', 'Connections')}>
        {catalog.loading || connections.loading ? <Loading /> : null}
        {catalog.error && (
          <div className="settings-item">
            <ErrorMessage text={catalog.error} />
          </div>
        )}
        {connections.error && (
          <div className="settings-item">
            <ErrorMessage text={connections.error} />
          </div>
        )}
        {connections.data?.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            spaces={spaces}
            workspaces={workspaces}
            onChanged={() => {
              setCreated(false);
              reload();
            }}
          />
        ))}
        {connections.data?.length === 0 && (
          <div className="settings-item">
            <EmptyState
              headingLevel={4}
              title={t('接続はまだありません', 'No connections yet')}
              description={t(
                '使うツールごとに接続を作成してください。',
                'Create a connection for each tool you use.',
              )}
            />
          </div>
        )}
        {!creating && (
          <div className="settings-item">
            <Button
              label={t('接続を作成', 'Create connection')}
              variant="primary"
              disabled={!catalog.data || !connections.data}
              onClick={() => {
                setCreated(false);
                setCreating(true);
              }}
            />
          </div>
        )}
      </Group>
      {creating && catalog.data && connections.data && (
        <ConnectionForm
          workspaceId={workspaceId}
          workspaces={workspaces}
          spaces={spaces}
          connections={connections.data}
          onCancel={() => setCreating(false)}
          onSaved={() => {
            setCreating(false);
            setCreated(true);
            reload();
          }}
        />
      )}
      {created && (
        <p className="settings-note" role="status">
          {t(
            '接続を作成しました。CLI で接続 ID を指定して使えます。',
            'Connection created. Select its connection ID in the CLI to use it.',
          )}
        </p>
      )}
      <Group title={t('最近の仕事', 'Recent jobs')}>
        {jobs.loading && <Loading />}
        {jobs.error && (
          <div className="settings-item">
            <ErrorMessage text={jobs.error} />
          </div>
        )}
        {jobs.data?.length === 0 && (
          <p className="settings-item settings-description">
            {t(
              '外部ツールからの仕事はまだありません。',
              'No jobs have been requested by external tools yet.',
            )}
          </p>
        )}
        {recent.map((job) => (
          <JobRow key={job.id} job={job} spaces={spaces} />
        ))}
      </Group>
      <div className="settings-row-actions">
        <Button label={t('再読み込み', 'Refresh')} onClick={reload} />
      </div>
    </>
  );
}
