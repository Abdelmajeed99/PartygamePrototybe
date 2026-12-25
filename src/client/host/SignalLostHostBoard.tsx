import type { SignalHostView, SignalRole } from '../../games/signal-lost';
import type { SessionScoreboard as SessionScoreboardData } from '../../shared/protocol';
import { useLocale, type Translate } from '../../i18n';
import { ColorDot, Countdown, ForwardIcon, SessionScoreboard } from '../ui';

interface HostBoardProps<TView> {
  view: TView;
  deadline: number | null;
  offset: number;
  onAction: (type: string, payload?: Record<string, unknown>) => void;
  colors?: Record<string, string>;
  session?: SessionScoreboardData | null;
}

function roleTagClass(role: SignalRole): string {
  return `tag tag-role-${role}`;
}

function roleName(role: SignalRole, t: Translate): string {
  if (role === 'compromised') return t('role.compromised');
  if (role === 'medic') return t('role.medic');
  return t('role.crew');
}

export function SignalLostHostBoard({
  view,
  deadline,
  offset,
  onAction,
  colors,
  session,
}: HostBoardProps<SignalHostView>) {
  const { t, n } = useLocale();
  const alive = view.players.filter((p) => p.alive);
  const nameOf = (id: string | null): string =>
    id ? (view.players.find((p) => p.id === id)?.name ?? t('common.unknown')) : t('common.unknown');

  return (
    <div className="host-game">
      <section className="card stage-card" aria-live="polite">
        {view.phase === 'night' && (
          <NightStage round={view.round} deadline={deadline} offset={offset} />
        )}

        {view.phase === 'day' && view.day && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">{t('signalHost.roundDay', { round: view.round })}</div>
                <h1 className="phase-title">{t('signalHost.morningReport')}</h1>
              </div>
              <Countdown deadline={deadline} offset={offset} />
            </div>

            {view.day.scattered ? (
              <div className="banner banner-warn">
                <bdi>{t('signalHost.scatteredBanner')}</bdi>
                <small>{t('signalHost.scatteredSmall')}</small>
              </div>
            ) : view.day.blocked ? (
              <div className="banner banner-ok" dir="auto">
                {t('signalHost.blockedBanner', { name: nameOf(view.day.attemptedCutId) })}
                <small>{t('signalHost.blockedSmall')}</small>
              </div>
            ) : view.day.cutOffName ? (
              <div className="banner banner-danger" dir="auto">
                {t('signalHost.cutOffBanner', { name: view.day.cutOffName })}
                <small>{t('signalHost.cutOffSmall')}</small>
              </div>
            ) : (
              <div className="banner banner-neutral">
                {t('signalHost.quietBanner')}
                <small>{t('signalHost.quietSmall')}</small>
              </div>
            )}

            <p className="stage-note">{t('signalHost.dayNote')}</p>

            <div className="action-dock" style={{ marginTop: 'auto' }}>
              <button
                type="button"
                className="btn-big"
                disabled={!view.canSkip}
                onClick={() => onAction('SKIP_DAY')}
              >
                {t('signalHost.callVote')} <ForwardIcon />
              </button>
            </div>
          </>
        )}

        {view.phase === 'vote' && view.vote && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">{t('signalHost.roundVote', { round: view.round })}</div>
                <h1 className="phase-title">{t('signalHost.whoEjected')}</h1>
              </div>
              <Countdown deadline={deadline} offset={offset} />
            </div>
            <p className="stage-lead">{t('signalHost.voteLead')}</p>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">{t('signalHost.ballotsIn')}</span>
                <bdi className="strong">
                  {n(view.vote.votedIds.length)} / {n(view.vote.totalVoters)}
                </bdi>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${view.vote.totalVoters ? (view.vote.votedIds.length / view.vote.totalVoters) * 100 : 0}%`,
                  }}
                />
              </div>
              <p className="small muted" style={{ marginTop: 8 }} dir="auto">
                <bdi>
                  {t(
                    view.vote.remainingVoters === 1
                      ? 'common.ballotsRemaining_one'
                      : 'common.ballotsRemaining_other',
                    { count: view.vote.remainingVoters },
                  )}
                </bdi>
              </p>
            </div>
            <div className="name-chips">
              {view.vote.eligibleIds.map((id) => {
                const done = view.vote!.votedIds.includes(id);
                return (
                  <span key={id} className={`name-chip ${done ? 'done' : 'waiting'}`}>
                    {done ? '✓ ' : '… '}
                    <ColorDot color={colors?.[id]} />
                    <bdi>{nameOf(id)}</bdi>
                  </span>
                );
              })}
            </div>
            <p className="stage-note">{t('signalHost.voteNote')}</p>
          </>
        )}

        {view.phase === 'over' && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">{t('signalHost.gameOver')}</div>
                <h1 className="phase-title">
                  {view.winner === 'crew' ? t('team.crewWins') : t('team.compromisedWins')}
                </h1>
              </div>
            </div>
            <div
              className={`banner ${view.winner === 'crew' ? 'banner-ok' : 'banner-danger'}`}
              dir="auto"
            >
              <bdi>{view.detail}</bdi>
            </div>
            {view.lastVote ? (
              <div className="stage-note" dir="auto">
                <strong>{t('signalHost.finalVote')}</strong>{' '}
                {view.lastVote.ejectedName ? (
                  <>
                    <bdi>
                      {t('signalHost.finalVoteEjectedBefore', { name: view.lastVote.ejectedName })}
                    </bdi>{' '}
                    <strong className={`role-text-${view.lastVote.role ?? 'crew'}`}>
                      {view.lastVote.role ? roleName(view.lastVote.role, t) : t('common.unknown')}
                    </strong>
                    {t('signalHost.finalVoteSuffix')}
                    {view.lastVote.tie ? t('signalHost.tieAtTop') : ''}
                  </>
                ) : view.lastVote.tie ? (
                  t('signalHost.tiedNoEject')
                ) : (
                  t('signalHost.noVotesCast')
                )}
              </div>
            ) : null}
            <p className="stage-note">{t('signalHost.overNote')}</p>
          </>
        )}
      </section>

      <aside className="host-side">
        <div className="card side-card">
          <div className="card-eyebrow">{t('signalHost.signalStatus')}</div>
          <h2 className="card-title">
            {t('signalHost.stillConnected', { alive: alive.length, total: view.players.length })}
          </h2>
          <div className="roster-grid" style={{ marginTop: 14 }}>
            {view.players.map((p) => {
              const voted = view.vote?.votedIds.includes(p.id) ?? false;
              return (
                <div
                  key={p.id}
                  className={`roster-chip${p.alive ? '' : ' dead'}${p.cutOff ? ' cut' : ''}`}
                >
                  <span className="rname">
                    <ColorDot color={colors?.[p.id]} />
                    <bdi>{p.name}</bdi>
                  </span>
                  <span className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                    {p.role ? (
                      <span className={roleTagClass(p.role)}>{roleName(p.role, t)}</span>
                    ) : null}
                    {voted ? <span className="tag tag-cut">{t('signalHost.votedTag')}</span> : null}
                    {p.cutOff ? (
                      <span className="tag tag-cut">{t('signalHost.cutOffTag')}</span>
                    ) : null}
                    {!p.alive ? <span className="tag">{t('signalHost.ejectedTag')}</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card side-card">
          <div className="card-eyebrow">{t('signalHost.howItWorks')}</div>
          <div className="stack-sm" style={{ marginTop: 10 }}>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>{t('signalHost.howNightStrong')}</strong>{' '}
              {t('signalHost.howNight')}
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>{t('signalHost.howDayStrong')}</strong>{' '}
              {t('signalHost.howDay')}
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>{t('signalHost.howVoteStrong')}</strong>{' '}
              {t('signalHost.howVote')}
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>{t('signalHost.howWinStrong')}</strong>{' '}
              {view.players.length >= 7
                ? t('signalHost.winRuleTwo', { count: view.players.length })
                : t('signalHost.winRuleOne', { count: view.players.length })}
            </p>
          </div>
        </div>

        {view.phase === 'over' && session && session.gamesPlayed > 0 ? (
          <SessionScoreboard session={session} colors={colors} className="card side-card" />
        ) : null}

        {view.lastVote && view.phase !== 'over' ? (
          <div className="card side-card">
            <div className="card-eyebrow">{t('signalHost.lastVote')}</div>
            <p
              style={{ marginTop: 8, fontSize: 17, fontWeight: 650, lineHeight: 1.4 }}
              dir="auto"
            >
              {view.lastVote.ejectedName ? (
                <>
                  <bdi>{t('signalHost.lastVoteEjectedBefore', { name: view.lastVote.ejectedName })}</bdi>{' '}
                  <span className={`role-text-${view.lastVote.role ?? 'crew'}`}>
                    {view.lastVote.role ? roleName(view.lastVote.role, t) : t('common.unknown')}
                  </span>
                  .
                </>
              ) : view.lastVote.tie ? (
                t('signalHost.lastVoteTie')
              ) : (
                t('signalHost.lastVoteNoVotes')
              )}
            </p>
            {view.lastVote.tally.length > 0 ? (
              <div className="stack-sm" style={{ marginTop: 10 }}>
                {view.lastVote.tally.map((entry) => (
                  <div
                    key={entry.targetId}
                    className="row"
                    style={{ justifyContent: 'space-between' }}
                  >
                    <span className="small" dir="auto">
                      <bdi>{entry.targetName}</bdi>
                    </span>
                    <span className="small strong">
                      {t(
                        entry.count === 1
                          ? 'signalHost.voteCountOne'
                          : 'signalHost.voteCountOther',
                        { count: entry.count },
                      )}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </aside>
    </div>
  );
}

function NightStage({
  round,
  deadline,
  offset,
}: {
  round: number;
  deadline: number | null;
  offset: number;
}) {
  const { t } = useLocale();
  return (
    <>
      <div className="phase-head">
        <div>
          <div className="card-eyebrow">{t('signalHost.roundNight', { round })}</div>
          <h1 className="phase-title">{t('signalHost.nightFalls')}</h1>
        </div>
        <Countdown deadline={deadline} offset={offset} />
      </div>
      <p className="stage-lead">{t('signalHost.nightLead')}</p>
      <div className="banner banner-info">
        {t('signalHost.eyesDown')}
        <small>{t('signalHost.eyesDownSmall')}</small>
      </div>
      <div className="stage-note">{t('signalHost.nightNote')}</div>
    </>
  );
}
