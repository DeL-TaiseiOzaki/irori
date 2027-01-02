import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentAccess,
  AgentId,
  AgentInfo,
  Space,
  UnavailableVault,
  WorkspaceProfile,
} from '../domain/types';
import { homeRows, type HomeSession } from '../domain/home';
import { t } from '../domain/i18n';
import { freeName } from '../domain/workspace-names';
import type { OpenTab } from '../domain/workspace-tabs';
import type { YourAi } from '../domain/you';
import { RestoreEnvironment } from './AccountSync';
import { appIcon, appVersion } from './branding';
import { RemoveVault } from './BrainSettings';
import { Button } from './controls';
import { chooseSetupDone, currentLastWorkspace, currentSetupDone } from './device-settings';
import { Dialog } from './Dialog';
import { ErrorMessage, errorText } from './ErrorMessage';
import { HomeComposer, type NewSession } from './HomeComposer';
import { HomeSessions } from './HomeSessions';
import { HomeVaults, vaultWays, WorkspaceDialog, type HomeGroup } from './HomeVaults';
import { hostEvents } from './host-events';
import { Icon } from './Icon';
import { RegisterSpace, type RegisterMode } from './RegisterSpace';
import { LanguageSwitch, Settings } from './Settings';
import { SetupGuide } from './SetupGuide';
import { UpdateNotice } from './UpdateNotice';
import { useAction } from './useAction';
import { useHomeSessions } from './useHomeSessions';
import { useSessionStates, type BoardStore } from './useSessionBoard';
import './home.css';

const host = window.irori;

/** A conversation the home opens, and the vault whose screen it is shown on; irori mode without one. */
export interface HomeDestination {
  owner: 'irori' | 'vault';
  /** The agent's id, or the vault's. */
  scopeId: string;
  id: string;
  agent: AgentId;
  vault?: string;
}

/**
 * The home (ADR 113), where the tab of a new session opens: a box that begins a session in
 * the vaults chosen under it, and the sessions of every workspace. Workspaces and vaults
 * are made, changed and removed here too. It stops nothing (ADR 037).
 */
export function Home({
  spaces,
  refresh,
  you,
  infos,
  board,
  vaultAgent,
  onVaultAgent,
  agentAccess,
  onAgentAccess,
  agentFor,
  onAgent,
  onRestored,
  onOpen,
  onShow,
  launch,
  open,
  here,
  onCloseTabs,
}: {
  spaces: Space[];
  refresh: () => Promise<void>;
  you?: YourAi;
  infos: AgentInfo[];
  board: BoardStore;
  vaultAgent: boolean;
  onVaultAgent: (on: boolean) => void;
  agentAccess: AgentAccess;
  onAgentAccess: (access: AgentAccess) => void;
  /** The CLI a vault's own agent was last used with. */
  agentFor: (scopeId: string) => AgentId;
  onAgent: (scopeId: string, agent: AgentId) => void;
  /** The environment saved on the GitHub account was restored here (ADR 026). */
  onRestored: () => Promise<void>;
  onOpen: (workspace: WorkspaceProfile) => void;
  /** Opens a conversation in its workspace's tab. */
  onShow: (workspace: WorkspaceProfile, at: HomeDestination) => void;
  launch: (
    scopeId: string,
    conversationId: string,
    send: () => Promise<string | null>,
  ) => Promise<string | null>;
  /** The workspaces open as tabs, in any window: they and their vaults are not removed while open. */
  open: OpenTab[];
  /** Those open in this window, whose tabs can be closed to remove them (ADR 037 D7). */
  here: OpenTab[];
  /** Closes these workspaces' tabs, then calls `then`; not called when the person keeps them. */
  onCloseTabs: (ids: string[], then: () => void) => void;
}) {
  const [profiles, setProfiles] = useState<WorkspaceProfile[]>([]);
  // The vaults this device lists whose folders could not be opened, with why.
  const [missing, setMissing] = useState<UnavailableVault[]>([]);
  const [adding, setAdding] = useState<RegisterMode>();
  const [restoring, setRestoring] = useState(false);
  const [removing, setRemoving] = useState<Space>();
  // The workspace whose registration is asked to go, until the person answers.
  const [dropping, setDropping] = useState<WorkspaceProfile>();
  // The workspace being changed, or a new one without an id.
  const [editing, setEditing] = useState<{ id?: string }>();
  const { busy, error, setError, run } = useAction();
  const report = (reason: unknown) => setError(errorText(reason));
  const readProfiles = async () => {
    const value = await host.workspaces();
    setProfiles(value);
    return value;
  };
  // A session begun here goes on without being shown to a person who has left meanwhile.
  const onPage = useRef(true);
  useEffect(() => {
    onPage.current = true;
    return () => {
      onPage.current = false;
    };
  }, []);
  const readMissing = () => host.unavailableVaults().then(setMissing, report);
  // The first-run guide (ADR 080), decided once the device's vaults and workspaces are
  // read: a device that never had either shows it until it is finished or put aside.
  // A device that has had one is past its first run, however it got there. Undecided
  // (undefined) shows nothing, so a first run does not flash the home first.
  const [guide, setGuide] = useState<boolean>();
  useEffect(() => {
    void readMissing();
    void Promise.all([readProfiles(), host.spaces()])
      .then(([value, vaults]) => {
        const first = !currentSetupDone() && !vaults.length && !value.length;
        setGuide(first);
        if (!first && !currentSetupDone()) void chooseSetupDone(true).catch(() => {});
      })
      .catch((reason) => {
        setGuide(false);
        report(reason);
      });
    // Another window, or the irori agent, may make or change one meanwhile.
    return hostEvents.onEvent((event) => {
      if (event.type === 'vaults') void readProfiles().catch(report);
    });
  }, []);

  // What the new session is about: vaults of one workspace, or of none.
  const [choice, setChoice] = useState<{ workspace?: string; vaults: string[] }>({ vaults: [] });
  const groups = useMemo<HomeGroup[]>(() => {
    const inOne = new Set(profiles.flatMap((profile) => profile.scopeIds));
    const loose = spaces.filter((space) => !inOne.has(space.scopeId));
    return [
      ...profiles.map((profile) => ({
        profile,
        members: profile.scopeIds.flatMap(
          (id) => spaces.find((space) => space.scopeId === id) ?? [],
        ),
      })),
      ...(loose.length ? [{ members: loose }] : []),
    ];
  }, [profiles, spaces]);
  const last = profiles.find((profile) => profile.id === currentLastWorkspace()) ?? profiles[0];
  const chosenGroup = groups.find((group) => group.profile?.id === choice.workspace);
  const chosen =
    chosenGroup?.members.filter((space) => choice.vaults.includes(space.scopeId)) ?? [];
  const workspace = chosen.length ? chosenGroup?.profile : last;
  const members = groups.find((group) => group.profile === workspace)?.members ?? [];

  const sessions = useHomeSessions();
  // What a vault no longer listed, or a workspace no longer saved, holds cannot be opened.
  const listed = useMemo(() => {
    const vaults = new Set(spaces.map((space) => space.scopeId));
    const saved = new Set(profiles.map((profile) => profile.id));
    return (sessions.data?.sessions ?? []).filter((session) =>
      session.irori
        ? session.workspace && saved.has(session.workspace)
        : vaults.has(session.scopeId),
    );
  }, [sessions.data, spaces, profiles]);
  const states = useSessionStates(board, listed);
  const rows = useMemo(
    () =>
      homeRows(
        { sessions: listed, tasks: sessions.data?.tasks ?? [] },
        (session) => states.get(session.id) ?? 'idle',
      ),
    [listed, sessions.data, states],
  );

  /** Saves a workspace of these vaults, under a name no workspace has yet. */
  async function workspaceOf(vaults: Space[], base: string, made = false) {
    await refresh();
    const names = (await readProfiles()).map((profile) => profile.name);
    const ids = vaults.map((space) => space.scopeId);
    return made
      ? host.saveWorkspace(freeName(base, names), ids, undefined, true)
      : host.saveWorkspace(freeName(base, names), ids);
  }
  /** The workspace a vault's session is opened in: the last used, if it has the vault. */
  async function homeOf(scopeId: string) {
    const holds = (profile?: WorkspaceProfile) => profile?.scopeIds.includes(scopeId);
    const found = holds(last) ? last : profiles.find(holds);
    if (found) return found;
    const space = spaces.find((item) => item.scopeId === scopeId)!;
    return workspaceOf([space], space.name, true);
  }
  // A vault in no workspace gets one as its session is opened: a second press waits for none.
  const showing = useRef(false);
  async function show(session: HomeSession) {
    if (showing.current) return;
    showing.current = true;
    try {
      await goTo(session);
    } finally {
      showing.current = false;
    }
  }
  async function goTo(session: HomeSession): Promise<void> {
    if (session.irori) {
      const profile = profiles.find((item) => item.id === session.workspace)!;
      const center = !session.chosen && session.centerId;
      return onShow(profile, {
        owner: 'irori',
        scopeId: session.scopeId,
        id: session.id,
        agent: session.agent,
        // One about a single vault belongs to that vault's screen; the others to irori mode.
        vault:
          center &&
          profile.scopeIds.includes(center) &&
          spaces.some((space) => space.scopeId === center)
            ? center
            : undefined,
      });
    }
    // With the vaults' own agents off, what one was handed is seen from who handed it.
    const parent = !vaultAgent && listed.find((item) => item.id === session.handedBy);
    if (parent) return goTo(parent);
    onShow(await homeOf(session.scopeId), {
      owner: 'vault',
      scopeId: session.scopeId,
      id: session.id,
      agent: session.agent,
      // Its screen then has the irori agent in every column: irori mode shows the vault's.
      vault: vaultAgent ? session.scopeId : undefined,
    });
  }
  /** Begins a session in its workspace and goes there, its first run under way. */
  async function begin({ owner, vaults, ...request }: NewSession) {
    let profile = workspace;
    if (!profile) {
      profile = await workspaceOf(chosen, chosen.map((space) => space.name).join(t('・', ' · ')));
      await readProfiles();
      // Should it not start, the same vaults stay chosen, now in their workspace.
      setChoice({ workspace: profile.id, vaults });
    }
    const irori = owner === 'irori';
    const scopeId = irori ? you!.id : vaults[0];
    try {
      if (irori) {
        // The workspace may keep its irori agent in a folder of its own (ADR 044).
        await host.showWorkspace(profile.id);
        if ((await host.yourAi()).state !== 'ready') await host.createYourAi();
      }
      const id = await host.createConversation(
        scopeId,
        request.agent,
        profile.id,
        vaults.length > 1 ? vaults : undefined,
      );
      await launch(scopeId, id, () =>
        host.start({
          ...request,
          scopeId,
          conversationId: id,
          ...(irori && { workspace: profile.id }),
        }),
      );
      if (onPage.current)
        onShow(profile, {
          owner,
          scopeId,
          id,
          agent: request.agent,
          vault: vaults.length === 1 ? vaults[0] : undefined,
        });
    } catch (reason) {
      if (irori && onPage.current) await host.showWorkspace(null).catch(() => {});
      throw reason;
    }
  }

  async function restored() {
    await onRestored();
    await readProfiles();
  }
  // Open in another window too, it stays: only this window's tabs can be closed here.
  const tabsWith = (tabs: OpenTab[], scopeId: string) =>
    tabs.filter((tab) => tab.scopeIds.includes(scopeId));
  const vaultElsewhere = (scopeId: string) =>
    tabsWith(open, scopeId).length > tabsWith(here, scopeId).length;
  const tabsOf = (tabs: OpenTab[], id: string) => tabs.filter((tab) => tab.id === id);
  /** A vault was taken off the list here: the chips and the workspaces let it go. */
  function vaultGone() {
    setRemoving(undefined);
    void refresh().then(readProfiles).catch(report);
  }
  function workspaceSaved(saved: WorkspaceProfile, opens: boolean) {
    setEditing(undefined);
    if (opens) onOpen(saved);
    else void readProfiles().catch(report);
  }
  function workspaceGone() {
    setDropping(undefined);
    void readProfiles().catch(report);
  }
  function closeGuide() {
    if (!currentSetupDone()) void chooseSetupDone(true).catch(report);
    setGuide(false);
  }
  /** The guide's vault is ready: a workspace of it opens, as the home would make it. */
  async function guideFinished(space: Space) {
    const saved = await workspaceOf([space], t('マイワークスペース', 'My workspace'), true);
    if (!currentSetupDone()) await chooseSetupDone(true).catch(() => {});
    onOpen(saved);
  }
  if (guide === undefined) return null;
  if (guide) return <SetupGuide onDone={guideFinished} onSkip={closeGuide} />;
  // It may go while it is changed: with the vault adding it made, taken off the list.
  const edited = profiles.find((profile) => profile.id === editing?.id);
  // A device with nothing yet has no session to begin: a vault comes first.
  const firstRun = !spaces.length && !profiles.length;
  return (
    <div className="start">
      <div className={`start-column chrome${firstRun ? '' : ' start-home'}`}>
        <header className="start-brand">
          <img className="brand-icon" src={appIcon} alt="" width="28" height="28" />
          <h1 className="start-title">
            irori <span>- IDE for Second Brain</span>
          </h1>
          <small>{appVersion} Preview</small>
        </header>
        {firstRun ? (
          <main className="start-main">
            <section aria-labelledby="start-add">
              <h2 id="start-add">{t('vault を追加', 'Add vault')}</h2>
              <div className="start-add">
                {vaultWays().map(({ mode, icon, label }, index) => (
                  <Button
                    key={mode}
                    size="md"
                    variant={index ? 'secondary' : 'primary'}
                    disabled={busy}
                    icon={<Icon name={icon} size={16} />}
                    label={label}
                    onClick={() => setAdding(mode)}
                  />
                ))}
                <Button
                  size="md"
                  disabled={busy}
                  icon={<Icon name="user" size={16} />}
                  label={t('GitHub から環境を復元', 'Restore from GitHub')}
                  onClick={() => setRestoring(true)}
                />
                <Button
                  size="md"
                  variant="ghost"
                  disabled={busy}
                  icon={<Icon name="question" size={16} />}
                  label={t('ガイドに沿って始める', 'Guided setup')}
                  onClick={() => setGuide(true)}
                />
              </div>
            </section>
            {error && <ErrorMessage text={error} />}
          </main>
        ) : (
          <main className="start-main start-grid">
            <section className="start-new" aria-labelledby="start-new">
              <h2 id="start-new">{t('新規セッション', 'New session')}</h2>
              <HomeComposer
                you={you}
                infos={infos}
                workspace={workspace}
                members={members}
                chosen={chosen}
                vaultAgent={vaultAgent}
                agentAccess={agentAccess}
                agentFor={agentFor}
                onAgent={onAgent}
                onUnchoose={(id) =>
                  setChoice((now) => ({ ...now, vaults: now.vaults.filter((item) => item !== id) }))
                }
                onStart={begin}
              />
              {error && <ErrorMessage text={error} />}
              <h3>vault</h3>
              <div className="start-vaults">
                <HomeVaults
                  groups={groups}
                  missing={missing}
                  last={last?.id}
                  chosenIn={chosenGroup}
                  chosen={chosen.map((space) => space.scopeId)}
                  disabled={busy}
                  profiles={profiles}
                  elsewhere={vaultElsewhere}
                  removable={({ id }) => tabsOf(open, id).length <= tabsOf(here, id).length}
                  onChoose={({ profile }, id, on) =>
                    setChoice((now) => {
                      // One of another workspace starts the choice anew.
                      const kept = now.workspace === profile?.id ? now.vaults : [];
                      return {
                        workspace: profile?.id,
                        vaults: on ? [...kept, id] : kept.filter((item) => item !== id),
                      };
                    })
                  }
                  onOpen={onOpen}
                  onEdit={({ id }) => setEditing({ id })}
                  onRemove={setDropping}
                  onTakeOff={setRemoving}
                  onMade={workspaceSaved}
                  onMake={() => setEditing({})}
                  onAdd={setAdding}
                  onRestore={() => setRestoring(true)}
                  onGuide={() => setGuide(true)}
                />
              </div>
            </section>
            <section className="start-list" aria-labelledby="start-sessions">
              <HomeSessions
                rows={rows}
                spaces={spaces}
                loading={!sessions.data && !sessions.error}
                onOpen={(session) => void run(() => show(session))}
                onChanged={sessions.refresh}
              />
              {sessions.error && <ErrorMessage text={sessions.error} />}
            </section>
          </main>
        )}
        <footer className="start-footer">
          <UpdateNotice host={host} quiet />
          <LanguageSwitch onError={report} />
          <Settings
            start
            vaultAgent={vaultAgent}
            onVaultAgent={onVaultAgent}
            agentAccess={agentAccess}
            onAgentAccess={onAgentAccess}
            onRestored={restored}
            onError={report}
          />
        </footer>
      </div>
      {restoring && (
        <RestoreEnvironment onClose={() => setRestoring(false)} onRestored={restored} />
      )}
      {editing && (!editing.id || edited) && (
        <WorkspaceDialog
          profile={edited}
          spaces={spaces}
          profiles={profiles}
          missing={missing}
          elsewhere={vaultElsewhere}
          onSaved={workspaceSaved}
          onRefresh={async () => {
            await refresh();
            await readMissing();
          }}
          onRetry={async (vault) => {
            try {
              await host.retryVault(vault.scopeId);
              await refresh();
            } finally {
              await readMissing();
            }
          }}
          onTakeOff={setRemoving}
          onClose={() => setEditing(undefined)}
        />
      )}
      {dropping && (
        <RemoveWorkspace
          profile={dropping}
          onClose={() => setDropping(undefined)}
          onRemoved={workspaceGone}
          closeFirst={
            tabsOf(here, dropping.id).length
              ? () => {
                  setDropping(undefined);
                  onCloseTabs([dropping.id], () => {
                    void host.removeWorkspace(dropping.id).then(workspaceGone).catch(report);
                  });
                }
              : undefined
          }
        />
      )}
      {removing && (
        <RemoveVault
          space={removing}
          onClose={() => setRemoving(undefined)}
          onRemoved={vaultGone}
          closeFirst={
            tabsWith(here, removing.scopeId).length
              ? (trashed) => {
                  const { scopeId } = removing;
                  setRemoving(undefined);
                  onCloseTabs(
                    tabsWith(here, scopeId).map((tab) => tab.id),
                    () => void host.removeSpace(scopeId, trashed).then(vaultGone).catch(report),
                  );
                }
              : undefined
          }
        />
      )}
      {adding && (
        <RegisterSpace
          mode={adding}
          onCancel={() => setAdding(undefined)}
          onRegistered={(space) => {
            setAdding(undefined);
            // A vault added here opens at once, in a workspace named after it.
            void run(async () => onOpen(await workspaceOf([space], space.name, true)));
          }}
        />
      )}
    </div>
  );
}

/**
 * Asks before a workspace's registration goes, as a vault's removal does: only making it
 * again brings it back. Its vaults and their notes are untouched.
 */
function RemoveWorkspace({
  profile,
  onClose,
  onRemoved,
  closeFirst,
}: {
  profile: WorkspaceProfile;
  onClose: () => void;
  onRemoved: () => void;
  /** It is open: its tab closes first, and the registration goes once it has. */
  closeFirst?: () => void;
}) {
  const { busy, error, run } = useAction();
  const label = t(`${profile.name} の登録を削除`, `Remove ${profile.name} registration`);
  return (
    <Dialog label={label} busy={busy} onClose={onClose}>
      <form
        className="modal"
        onSubmit={(event) => {
          event.preventDefault();
          if (closeFirst) return closeFirst();
          void run(async () => {
            await host.removeWorkspace(profile.id);
            onRemoved();
          });
        }}
      >
        <h2>{label}</h2>
        <p>{t('vault とノートはそのまま残ります。', 'Its vaults and notes stay as they are.')}</p>
        {error && <ErrorMessage text={error} />}
        <div className="actions">
          <Button
            variant="ghost"
            size="md"
            label={t('キャンセル', 'Cancel')}
            disabled={busy}
            // The answer that keeps everything is the one a stray key gives.
            data-autofocus
            onClick={onClose}
          />
          <Button
            type="submit"
            variant="primary"
            size="md"
            label={closeFirst ? t('タブを閉じて削除', 'Close tab and remove') : t('削除', 'Remove')}
            disabled={busy}
          />
        </div>
      </form>
    </Dialog>
  );
}
