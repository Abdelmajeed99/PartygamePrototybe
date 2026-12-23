import type { SignalHostView, SignalRole } from '../../games/signal-lost';
import { Countdown } from '../ui';

interface HostBoardProps<TView> {
  view: TView;
  deadline: number | null;
  offset: number;
  onAction: (type: string, payload?: Record<string, unknown>) => void;
}

function roleTagClass(role: SignalRole): string {
  return `tag tag-role-${role}`;
}

function roleName(role: SignalRole): string {
  if (role === 'compromised') return 'Compromised';
  if (role === 'medic') return 'Medic';
  return 'Crew';
}

export function SignalLostHostBoard({
  view,
  deadline,
  offset,
  onAction,
}: HostBoardProps<SignalHostView>) {
  const alive = view.players.filter((p) => p.alive);
  const nameOf = (id: string | null): string =>
    id ? (view.players.find((p) => p.id === id)?.name ?? 'Unknown') : 'Unknown';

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
                <div className="card-eyebrow">Round {view.round} · Day</div>
                <h1 className="phase-title">Morning report</h1>
              </div>
              <Countdown deadline={deadline} offset={offset} />
            </div>

            {view.day.scattered ? (
              <div className="banner banner-warn">
                The Compromised couldn’t agree on a target — nobody was cut off last night.
                <small>The night was scattered. Everyone is still in the game.</small>
              </div>
            ) : view.day.blocked ? (
              <div className="banner banner-ok">
                Someone tried to cut off <strong>{nameOf(view.day.attemptedCutId)}</strong> — but the
                Medic blocked it!
                <small>Nobody was cut off. Everyone can vote today.</small>
              </div>
            ) : view.day.cutOffName ? (
              <div className="banner banner-danger">
                <strong>{view.day.cutOffName}</strong> was cut off last night.
                <small>They are still in the game, but they can’t vote today.</small>
              </div>
            ) : (
              <div className="banner banner-neutral">
                A quiet night — nobody was cut off.
                <small>Everyone can vote today.</small>
              </div>
            )}

            <p className="stage-note">
              Talk it through out loud. When the table is ready, skip straight to the vote — or let
              the timer run out and voting starts automatically.
            </p>

            <div className="action-dock" style={{ marginTop: 'auto' }}>
              <button
                type="button"
                className="btn-big"
                disabled={!view.canSkip}
                onClick={() => onAction('SKIP_DAY')}
              >
                Call the vote now ▶
              </button>
            </div>
          </>
        )}

        {view.phase === 'vote' && view.vote && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">Round {view.round} · Vote</div>
                <h1 className="phase-title">Who gets ejected?</h1>
              </div>
              <Countdown deadline={deadline} offset={offset} />
            </div>
            <p className="stage-lead">
              Everyone who is alive and wasn’t cut off votes on their phone. The most-voted player is
              ejected and their role is revealed. A tie ejects nobody.
            </p>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">Ballots in</span>
                <span className="strong">
                  {view.vote.votedIds.length} / {view.vote.totalVoters}
                </span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${view.vote.totalVoters ? (view.vote.votedIds.length / view.vote.totalVoters) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
            <div className="name-chips">
              {view.vote.eligibleIds.map((id) => {
                const done = view.vote!.votedIds.includes(id);
                return (
                  <span key={id} className={`name-chip ${done ? 'done' : 'waiting'}`}>
                    {done ? '✓ ' : '… '}
                    {nameOf(id)}
                  </span>
                );
              })}
            </div>
            <p className="stage-note">
              Voters can change their mind until every ballot is in. When the last vote lands, the
              result appears here.
            </p>
          </>
        )}

        {view.phase === 'over' && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">Game over</div>
                <h1 className="phase-title">
                  {view.winner === 'crew' ? '🛰️ Crew wins!' : '📡 Compromised win!'}
                </h1>
              </div>
            </div>
            <div className={`banner ${view.winner === 'crew' ? 'banner-ok' : 'banner-danger'}`}>
              {view.detail}
            </div>
            {view.lastVote ? (
              <div className="stage-note">
                <strong>Final vote:</strong>{' '}
                {view.lastVote.ejectedName ? (
                  <>
                    {view.lastVote.ejectedName} was ejected — they were{' '}
                    <strong className={`role-text-${view.lastVote.role ?? 'crew'}`}>
                      {view.lastVote.role ? roleName(view.lastVote.role) : 'Unknown'}
                    </strong>
                    .
                    {view.lastVote.tie ? ' (There was also a tie at the top.)' : ''}
                  </>
                ) : view.lastVote.tie ? (
                  'the vote was tied, so nobody was ejected.'
                ) : (
                  'no votes were cast.'
                )}
              </div>
            ) : null}
            <p className="stage-note">
              Every role is now shown in the player list. Start a new room from the top of the screen
              to play again.
            </p>
          </>
        )}
      </section>

      <aside className="host-side">
        <div className="card side-card">
          <div className="card-eyebrow">Signal status</div>
          <h2 className="card-title">
            {alive.length} of {view.players.length} still connected to the signal
          </h2>
          <div className="roster-grid" style={{ marginTop: 14 }}>
            {view.players.map((p) => {
              const voted = view.vote?.votedIds.includes(p.id) ?? false;
              return (
                <div
                  key={p.id}
                  className={`roster-chip${p.alive ? '' : ' dead'}${p.cutOff ? ' cut' : ''}`}
                >
                  <span className="rname">{p.name}</span>
                  <span className="row" style={{ gap: 5, flexWrap: 'nowrap' }}>
                    {p.role ? (
                      <span className={roleTagClass(p.role)}>{roleName(p.role)}</span>
                    ) : null}
                    {voted ? <span className="tag tag-cut">Voted</span> : null}
                    {p.cutOff ? <span className="tag tag-cut">Cut off</span> : null}
                    {!p.alive ? <span className="tag">Ejected</span> : null}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card side-card">
          <div className="card-eyebrow">How Signal Lost works</div>
          <div className="stack-sm" style={{ marginTop: 10 }}>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>Night (60s):</strong> the Compromised secretly
              pick a Crew-side player to cut off. A secret Medic protects one player. If they match,
              the cut is blocked. Two Compromised must agree or the cut scatters.
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>Day (3 min):</strong> the table discusses. The
              host can skip to the vote early.
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>Vote (30s):</strong> everyone alive except the
              player cut off last night votes. Plurality ejects and reveals a role; a tie ejects
              nobody.
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>Win:</strong>{' '}
              {view.players.length >= 7 ? 'Two' : 'One'} Compromised{' '}
              {view.players.length >= 7 ? 'are' : 'is'} hiding among {view.players.length} players.
              Crew wins when every Compromised is ejected; Compromised win when they equal or outnumber
              everyone else.
            </p>
          </div>
        </div>

        {view.lastVote && view.phase !== 'over' ? (
          <div className="card side-card">
            <div className="card-eyebrow">Last vote</div>
            <p style={{ marginTop: 8, fontSize: 17, fontWeight: 650, lineHeight: 1.4 }}>
              {view.lastVote.ejectedName ? (
                <>
                  {view.lastVote.ejectedName} was ejected —{' '}
                  <span className={`role-text-${view.lastVote.role ?? 'crew'}`}>
                    {view.lastVote.role ? roleName(view.lastVote.role) : 'Unknown'}
                  </span>
                  .
                </>
              ) : view.lastVote.tie ? (
                'Tie — nobody was ejected.'
              ) : (
                'No votes were cast — nobody was ejected.'
              )}
            </p>
            {view.lastVote.tally.length > 0 ? (
              <div className="stack-sm" style={{ marginTop: 10 }}>
                {view.lastVote.tally.map((t) => (
                  <div key={t.targetId} className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="small">{t.targetName}</span>
                    <span className="small strong">{t.count} vote{t.count === 1 ? '' : 's'}</span>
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
  return (
    <>
      <div className="phase-head">
        <div>
          <div className="card-eyebrow">Round {round} · Night</div>
          <h1 className="phase-title">Night falls</h1>
        </div>
        <Countdown deadline={deadline} offset={offset} />
      </div>
      <p className="stage-lead">
        The Compromised are choosing someone to cut off. The Medic may protect one player. Everyone
        else — keep your eyes on your own phone.
      </p>
      <div className="banner banner-info">
        🌙 Eyes down. Phones only.
        <small>
          Night ends automatically when the timer hits zero — or early as soon as the Compromised
          agree on a target and the Medic has made a choice.
        </small>
      </div>
      <div className="stage-note">
        Whispers are allowed, but nobody may show their phone. In the morning this screen will show
        whether a cut was made, blocked, or scattered.
      </div>
    </>
  );
}
