import type React from 'react';
import type {
  SignalDayView,
  SignalPlayerView,
  SignalPublicPlayer,
  SignalRole,
  SignalVoteResultView,
} from '../../games/signal-lost';
import { useLocale, type Translate } from '../../i18n';
import { ColorDot, Countdown, SessionScoreboard } from '../ui';
import type { PlayerScreenProps } from './props';

function roleTitle(role: SignalRole, t: Translate): string {
  if (role === 'compromised') return t('role.compromised');
  if (role === 'medic') return t('role.medic');
  return t('role.crew');
}

function roleBlurb(role: SignalRole, t: Translate): string {
  if (role === 'compromised') return t('role.compromised.blurb');
  if (role === 'medic') return t('role.medic.blurb');
  return t('role.crew.blurb');
}

function PhaseHeader({
  label,
  deadline,
  offset,
}: {
  label: string;
  deadline: number | null;
  offset: number;
}) {
  return (
    <div className="row" style={{ justifyContent: 'space-between' }}>
      <span className="section-label" style={{ marginBottom: 0 }} dir="auto">
        <bdi>{label}</bdi>
      </span>
      <Countdown deadline={deadline} offset={offset} />
    </div>
  );
}

function Roster({
  players,
  youId,
  showRoles,
  selectedId,
  onPick,
  votedIds,
  emptyText,
  colors,
}: {
  players: SignalPublicPlayer[];
  youId: string;
  showRoles: boolean;
  selectedId?: string | null;
  onPick?: (id: string) => void;
  votedIds?: string[];
  emptyText?: string;
  colors?: Record<string, string>;
}) {
  const { t } = useLocale();
  if (players.length === 0) {
    return <p className="small muted">{emptyText ?? t('signalPlayer.nobodyAvailable')}</p>;
  }
  return (
    <div className="tap-list">
      {players.map((p) => {
        const selected = selectedId === p.id;
        const labels: string[] = [];
        if (p.id === youId) labels.push(t('common.you'));
        if (showRoles && p.role) labels.push(roleTitle(p.role, t));
        if (p.cutOff) labels.push(t('signalPlayer.cutOffTag'));
        if (!p.alive) labels.push(t('signalPlayer.ejectedTag'));
        if (votedIds?.includes(p.id)) labels.push(t('signalPlayer.votedTag'));

        if (onPick && p.alive) {
          return (
            <button
              key={p.id}
              type="button"
              className={`tap-btn${selected ? ' selected' : ''}`}
              aria-pressed={selected}
              onClick={() => {
                if (!selected) onPick(p.id);
              }}
            >
              <span className="tap-main">
                <ColorDot color={colors?.[p.id]} />
                <bdi>{p.name}</bdi>
              </span>
              <span className="tap-side" dir="auto">
                {selected ? t('signalPlayer.picked') : labels.join(t('common.partSeparator'))}
              </span>
            </button>
          );
        }
        return (
          <div key={p.id} className={`pick-row${p.alive ? '' : ' dead'}`}>
            <span className="tap-main">
              <ColorDot color={colors?.[p.id]} />
              <bdi>{p.name}</bdi>
            </span>
            <span className="tap-side" dir="auto">
              {selected
                ? t('signalPlayer.yourVoteTag')
                : labels.join(t('common.partSeparator'))}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function LastVoteLine({ lastVote }: { lastVote: SignalVoteResultView }) {
  const { t } = useLocale();
  if (lastVote.ejectedName) {
    return (
      <>
        <bdi>{t('signalPlayer.lastVoteEjectedBefore', { name: lastVote.ejectedName })}</bdi>{' '}
        <strong className={`role-text-${lastVote.role ?? 'crew'}`}>
          {lastVote.role ? roleTitle(lastVote.role, t) : t('common.unknown')}
        </strong>
        .
      </>
    );
  }
  if (lastVote.tie) return <>{t('signalPlayer.lastVoteTie')}</>;
  return <>{t('signalPlayer.lastVoteNoVotes')}</>;
}

function DayReport({
  day,
  youId,
  nameOf,
}: {
  day: SignalDayView;
  youId: string;
  nameOf: (id: string | null) => string;
}) {
  const { t } = useLocale();
  if (day.scattered) {
    return (
      <div className="banner banner-warn">
        {t('signalPlayer.dayScattered')}
        <small>{t('signalPlayer.dayScatteredSmall')}</small>
      </div>
    );
  }
  if (day.blocked) {
    return (
      <div className="banner banner-ok" dir="auto">
        {t('signalPlayer.dayBlocked', { name: nameOf(day.attemptedCutId) })}
        <small>{t('signalPlayer.dayBlockedSmall')}</small>
      </div>
    );
  }
  if (day.cutOffId) {
    const isYou = day.cutOffId === youId;
    return (
      <div className="banner banner-danger" dir="auto">
        {t('signalPlayer.dayCutOff', { name: nameOf(day.cutOffId) })}
        <small>{isYou ? t('signalPlayer.dayCutOffYou') : t('signalPlayer.dayCutOffOther')}</small>
      </div>
    );
  }
  return (
    <div className="banner banner-neutral">
      {t('signalPlayer.dayQuiet')}
      <small>{t('signalPlayer.dayQuietSmall')}</small>
    </div>
  );
}

export function SignalPlayerScreen({
  view,
  deadline,
  offset,
  action,
  colors,
  session,
}: PlayerScreenProps<SignalPlayerView>) {
  const { t, n } = useLocale();
  const { you, night, vote } = view;
  const nameOf = (id: string | null): string =>
    id ? (view.players.find((p) => p.id === id)?.name ?? t('common.unknown')) : t('common.unknown');
  const alive = view.players.filter((p) => p.alive);
  const showRoles = view.rolesRevealed;
  const phaseLabel =
    view.phase === 'night'
      ? t('signalPlayer.phaseNight', { round: view.round })
      : view.phase === 'day'
        ? t('signalPlayer.phaseDay', { round: view.round })
        : view.phase === 'vote'
          ? t('signalPlayer.phaseVote', { round: view.round })
          : t('signalPlayer.phaseOver');

  /* ----------------------------- OVER ----------------------------- */
  if (view.phase === 'over') {
    const youCompromised = you.role === 'compromised';
    const crewWon = view.winner === 'crew';
    const won = youCompromised !== crewWon;
    return (
      <div className="stack">
        <div className={`banner ${won ? 'banner-ok' : 'banner-danger'}`} style={{ fontSize: 21 }}>
          {crewWon ? t('team.crewWins') : t('team.compromisedWins')}
          <small>
            <bdi>{view.detail}</bdi>
          </small>
        </div>
        <div className="player-card">
          <div className="section-label">{t('signalPlayer.yourResult')}</div>
          <p style={{ fontSize: 18, lineHeight: 1.4, fontWeight: 650 }} dir="auto">
            <bdi>
              {won
                ? t('signalPlayer.wonAs', { role: roleTitle(you.role, t) })
                : t('signalPlayer.lostAs', { role: roleTitle(you.role, t) })}
            </bdi>
          </p>
          {view.lastVote ? (
            <p className="small muted" style={{ marginTop: 8 }} dir="auto">
              <strong>{t('signalPlayer.finalVote')}</strong> <LastVoteLine lastVote={view.lastVote} />
            </p>
          ) : null}
          <p className="small muted" style={{ marginTop: 8 }}>
            {t('signalPlayer.allRolesNote')}
          </p>
        </div>
        <div className="player-card">
          <div className="section-label">{t('signalPlayer.allRoles')}</div>
          <Roster players={view.players} youId={you.id} showRoles colors={colors} />
        </div>
        <SessionScoreboard session={session} colors={colors} className="player-card" />
      </div>
    );
  }

  const roleClass = view.spectator ? 'spectator' : you.role;
  const isCompromised = you.alive && you.role === 'compromised';
  const isMedic = you.alive && you.role === 'medic';

  /* ----------------------------- NIGHT ----------------------------- */
  let nightBody: React.ReactNode = null;
  if (view.phase === 'night' && night) {
    if (view.spectator) {
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <p style={{ fontSize: 18, fontWeight: 650, marginTop: 8 }}>
              {t('signalPlayer.spectatingRound')}
            </p>
            <p className="small muted" style={{ marginTop: 6 }}>
              {showRoles
                ? t('signalPlayer.spectatingNightBlurb')
                : t('signalPlayer.spectatorHiddenBlurb')}
            </p>
          </div>
          {view.lastVote ? (
            <div className="banner banner-neutral">
              <span className="tiny muted strong">{t('signalPlayer.lastVoteUpper')}</span>
              <br />
              <LastVoteLine lastVote={view.lastVote} />
            </div>
          ) : null}
          <div className="player-card">
            <div className="section-label">{t('signalPlayer.players')}</div>
            <Roster players={view.players} youId={you.id} showRoles={showRoles} colors={colors} />
          </div>
        </>
      );
    } else if (isCompromised) {
      const teammates = night.teammates ?? [];
      const teammateIds = new Set(teammates.map((mate) => mate.id));
      const targets = alive.filter((p) => p.id !== you.id && !teammateIds.has(p.id));
      const pickedName = nameOf(night.yourPick);
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <h2 style={{ marginTop: 8 }}>{t('signalPlayer.whoCutOff')}</h2>
            <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
              {t('signalPlayer.compromisedBlurb')}
            </p>
          </div>

          {teammates.length > 0 ? (
            <div className="player-card">
              <div className="section-label">
                {teammates.length > 1
                  ? t('signalPlayer.fellowSaboteur_other')
                  : t('signalPlayer.fellowSaboteur_one')}
              </div>
              <div className="stack-sm">
                {teammates.map((mate) => (
                  <div
                    key={mate.id}
                    className="row"
                    style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}
                  >
                    <span style={{ fontWeight: 700, fontSize: 17, display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                      <ColorDot color={colors?.[mate.id]} />
                      <bdi>{mate.name}</bdi>
                    </span>
                    <span className="small muted" style={{ textAlign: 'end' }} dir="auto">
                      {!mate.alive
                        ? t('signalPlayer.teammateEjected')
                        : mate.pick
                          ? t('signalPlayer.teammatePicks', { name: nameOf(mate.pick) })
                          : t('signalPlayer.thinking')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {night.yourPick ? (
            <div className="banner banner-info" dir="auto">
              {t('signalPlayer.yourPick')}{' '}
              <strong>
                <bdi>{pickedName}</bdi>
              </strong>
              <small>{t('signalPlayer.yourPickSmall')}</small>
            </div>
          ) : (
            <div className="banner banner-neutral">
              {t('signalPlayer.pickTarget')}
              <small>{t('signalPlayer.pickTargetSmall')}</small>
            </div>
          )}

          <div className="player-card">
            <div className="section-label">{t('signalPlayer.chooseTarget')}</div>
            <Roster
              players={targets}
              youId={you.id}
              showRoles={false}
              selectedId={night.yourPick}
              onPick={(id) => action('PICK_TARGET', { targetId: id })}
              emptyText={t('signalPlayer.noTargets')}
              colors={colors}
            />
          </div>
        </>
      );
    } else if (isMedic) {
      const pickedName = nameOf(night.yourPick);
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <h2 style={{ marginTop: 8 }}>{t('signalPlayer.whoProtect')}</h2>
            <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
              {t('signalPlayer.medicBlurb')}
            </p>
          </div>
          {night.yourPick ? (
            <div className="banner banner-ok" dir="auto">
              <bdi>{t('signalPlayer.protecting', { name: pickedName })}</bdi>
              <small>{t('signalPlayer.protectingSmall')}</small>
            </div>
          ) : (
            <div className="banner banner-neutral">
              {t('signalPlayer.protectTap')}
              <small>{t('signalPlayer.protectTapSmall')}</small>
            </div>
          )}
          <div className="player-card">
            <div className="section-label">{t('signalPlayer.protectSomeone')}</div>
            <Roster
              players={alive}
              youId={you.id}
              showRoles={false}
              selectedId={night.yourPick}
              onPick={(id) => action('PROTECT', { targetId: id })}
              colors={colors}
            />
          </div>
        </>
      );
    } else {
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <h2 style={{ marginTop: 8 }}>{t('signalPlayer.nightFalls')}</h2>
            <p style={{ marginTop: 8, fontSize: 15, lineHeight: 1.5, color: 'var(--muted)' }}>
              {t('signalPlayer.crewNightBlurb')}
            </p>
          </div>
          {night.waitingOn ? (
            <div className="banner banner-info" dir="auto">
              <bdi>{night.waitingOn}</bdi>
            </div>
          ) : null}
          {view.lastVote ? (
            <div className="banner banner-neutral">
              <span className="tiny muted strong">{t('signalPlayer.lastVoteUpper')}</span>
              <br />
              <LastVoteLine lastVote={view.lastVote} />
            </div>
          ) : null}
          <div className="player-card">
            <div className="section-label">{t('signalPlayer.players')}</div>
            <Roster players={view.players} youId={you.id} showRoles={false} colors={colors} />
          </div>
        </>
      );
    }
  }

  /* ------------------------------ DAY ------------------------------ */
  let dayBody: React.ReactNode = null;
  if (view.phase === 'day' && view.day) {
    dayBody = (
      <>
        <div className="player-card">
          <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
          <div style={{ marginTop: 10 }}>
            <DayReport day={view.day} youId={you.id} nameOf={nameOf} />
          </div>
        </div>
        {view.lastVote ? (
          <div className="banner banner-neutral">
            <span className="tiny muted strong">{t('signalPlayer.lastVoteUpper')}</span>
            <br />
            <LastVoteLine lastVote={view.lastVote} />
          </div>
        ) : null}
        <div className="player-card">
          <div className="section-label">{t('signalPlayer.whatNow')}</div>
          <p style={{ fontSize: 15, lineHeight: 1.5 }}>
            {view.spectator
              ? showRoles
                ? t('signalPlayer.spectatingDay')
                : t('signalPlayer.spectatingDayHidden')
              : you.cutOff
                ? t('signalPlayer.cutOffDay')
                : t('signalPlayer.dayBlurb')}
          </p>
        </div>
        <div className="player-card">
          <div className="section-label">{t('signalPlayer.players')}</div>
          <Roster players={view.players} youId={you.id} showRoles={showRoles} colors={colors} />
        </div>
      </>
    );
  }

  /* ------------------------------ VOTE ----------------------------- */
  let voteBody: React.ReactNode = null;
  if (view.phase === 'vote' && vote) {
    const targets = alive.filter((p) => p.id !== you.id);
    const pct = vote.totalVoters > 0 ? (vote.votedIds.length / vote.totalVoters) * 100 : 0;
    voteBody = (
      <>
        <div className="player-card">
          <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
          {vote.eligible ? (
            <>
              <h2 style={{ marginTop: 8 }}>{t('signalPlayer.whoEject')}</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                {t('signalPlayer.voteBlurb')}
              </p>
            </>
          ) : view.spectator ? (
            <>
              <h2 style={{ marginTop: 8 }}>{t('signalPlayer.voteIsOn')}</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                {t('signalPlayer.spectatingVote')}
              </p>
            </>
          ) : (
            <>
              <h2 style={{ marginTop: 8 }}>{t('signalPlayer.cantVote')}</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                {t('signalPlayer.cutOffVote')}
              </p>
            </>
          )}
          <div style={{ marginTop: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="small muted strong">{t('signalPlayer.ballotsIn')}</span>
              <bdi className="small strong">
                {n(vote.votedIds.length)} / {n(vote.totalVoters)}
              </bdi>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="small muted" style={{ marginTop: 8 }} dir="auto">
              <bdi>
                {t(
                  vote.remainingVoters === 1
                    ? 'common.ballotsRemaining_one'
                    : 'common.ballotsRemaining_other',
                  { count: vote.remainingVoters },
                )}
              </bdi>
            </p>
          </div>
        </div>

        {vote.eligible && vote.yourVote ? (
          <div className="banner banner-info" dir="auto">
            {t('signalPlayer.yourVote')}{' '}
            <strong>
              <bdi>{nameOf(vote.yourVote)}</bdi>
            </strong>
            <small>{t('signalPlayer.yourVoteSmall')}</small>
          </div>
        ) : null}

        {vote.eligible ? (
          <div className="player-card">
            <div className="section-label">{t('signalPlayer.yourVoteLabel')}</div>
            <Roster
              players={targets}
              youId={you.id}
              showRoles={false}
              selectedId={vote.yourVote}
              onPick={(id) => action('VOTE', { targetId: id })}
              emptyText={t('signalPlayer.noOneToVote')}
              colors={colors}
            />
          </div>
        ) : (
          <div className="player-card">
            <div className="section-label">{t('signalPlayer.players')}</div>
            <Roster
              players={view.players}
              youId={you.id}
              showRoles={showRoles}
              votedIds={vote.votedIds}
              colors={colors}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <div className="stack">
      <div className={`role-card ${roleClass}`}>
        <div className="role-kicker" dir="auto">
          {view.spectator && !showRoles
            ? t('signalPlayer.spectatingRolesHidden')
            : view.spectator
              ? t('signalPlayer.spectatingRoles')
              : t('signalPlayer.secretRole')}
          {t('common.partSeparator')}
          <ColorDot color={colors?.[you.id]} />
          <bdi>{you.name}</bdi>
        </div>
        <div className="role-name">
          {view.spectator ? t('signalPlayer.ejected') : roleTitle(you.role, t)}
          {!view.spectator && isCompromised ? ' 🕯️' : null}
          {!view.spectator && you.role === 'medic' ? ' ✚' : null}
        </div>
        <p>
          {view.spectator
            ? showRoles
              ? t('signalPlayer.spectatorBlurb')
              : t('signalPlayer.spectatorHiddenBlurb')
            : roleBlurb(you.role, t)}
        </p>
      </div>
      {nightBody}
      {dayBody}
      {voteBody}
    </div>
  );
}
