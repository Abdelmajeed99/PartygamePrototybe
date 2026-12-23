import type { BluffHostView } from '../../games/bluff';
import { optionLetter } from '../ui';

export function BluffHostBoard({
  view,
  onAction,
}: {
  view: BluffHostView;
  deadline: number | null;
  offset: number;
  onAction: (type: string, payload?: Record<string, unknown>) => void;
}) {
  const answerers = view.players.filter((p) => !p.isReader);
  const ranked = [...view.players].sort((a, b) => b.score - a.score);
  const gainById = new Map<string, number>(
    (view.reveal?.points ?? []).map((p) => [p.playerId, p.points]),
  );
  const leaderScore = ranked[0]?.score ?? 0;
  const reveal = view.reveal;

  return (
    <div className="host-game">
      <section className="card stage-card" aria-live="polite">
        {view.phase === 'answering' && view.question && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">Round {view.round} · Make up a lie</div>
                <h1 className="phase-title">The question is…</h1>
              </div>
              <span className="pill pill-accent">Reader: {view.readerName}</span>
            </div>
            <div className="question-card">“{view.question.question}”</div>
            <p className="stage-lead">
              Everyone except <strong>{view.readerName}</strong> is typing a fake answer on their
              phone.
            </p>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">Lies submitted</span>
                <span className="strong">
                  {view.submittedCount} / {view.answererCount}
                </span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${view.answererCount ? (view.submittedCount / view.answererCount) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
            <div className="name-chips">
              {answerers.map((p) => {
                const done = view.submittedNames.includes(p.name);
                return (
                  <span key={p.id} className={`name-chip ${done ? 'done' : 'waiting'}`}>
                    {done ? '✓ ' : '… '}
                    {p.name}
                  </span>
                );
              })}
            </div>
            <p className="stage-note">
              The Reader reads the question out loud. Don’t give away the real answer! When every
              lie is in, the real answer joins the pile and voting begins on everyone’s phones.
            </p>
          </>
        )}

        {view.phase === 'voting' && view.question && view.options && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">Round {view.round} · Vote</div>
                <h1 className="phase-title">Which one is the truth?</h1>
              </div>
              <span className="pill pill-accent">Reader: {view.readerName}</span>
            </div>
            <p className="stage-lead">“{view.question.question}”</p>
            <div className="options-grid">
              {view.options.map((option, index) => (
                <div key={option.id} className="option-card">
                  <span className="option-letter">{optionLetter(index)}</span>
                  <span className="option-text">{option.text}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">Ballots in</span>
                <span className="strong">
                  {view.votedCount} / {view.voterCount}
                </span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${view.voterCount ? (view.votedCount / view.voterCount) * 100 : 0}%`,
                  }}
                />
              </div>
            </div>
            <div className="name-chips">
              {answerers.map((p) => {
                const done = view.votedNames.includes(p.name);
                return (
                  <span key={p.id} className={`name-chip ${done ? 'done' : 'waiting'}`}>
                    {done ? '✓ ' : '… '}
                    {p.name}
                  </span>
                );
              })}
            </div>
            <p className="stage-note">
              Read the options aloud. Everyone except the Reader votes on their phone — and nobody
              may vote for their own lie. Voters can change their pick until the last ballot is in.
            </p>
          </>
        )}

        {(view.phase === 'reveal' || view.phase === 'over') && reveal && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">
                  {view.phase === 'over' ? 'Game over' : `Round ${view.round} · Reveal`}
                </div>
                <h1 className="phase-title">
                  {view.phase === 'over' ? `🏆 ${view.winnerName} wins!` : 'The truth comes out'}
                </h1>
              </div>
              {view.phase === 'over' ? <span className="pill pill-ok">First to 5000</span> : null}
            </div>

            {view.phase === 'over' ? (
              <div className="banner banner-ok">
                {view.detail}
                <small>Start a new room from the top of the screen to play again.</small>
              </div>
            ) : null}

            <p className="stage-lead">“{reveal.question}”</p>
            <div className="options-grid">
              {reveal.options.map((option, index) => (
                <div key={option.id} className={`option-card${option.isTruth ? ' truth' : ''}`}>
                  <span className="option-letter">{optionLetter(index)}</span>
                  <span className="option-text">{option.text}</span>
                  <span className="option-meta">
                    <span className="meta-strong">
                      {option.isTruth ? '✓ The truth' : `Lie by ${option.authorName ?? 'Unknown'}`}
                    </span>
                    <span>
                      {option.voterNames.length > 0
                        ? `Voted by ${option.voterNames.join(', ')}`
                        : 'Nobody voted for this'}
                    </span>
                  </span>
                </div>
              ))}
            </div>

            <div className="name-chips">
              {reveal.readerBonus ? (
                <span className="pill pill-accent">
                  Nobody found the truth — Reader {view.readerName} gets +500
                </span>
              ) : (
                <span className="pill pill-ok">
                  Found the truth (+500 each): {reveal.truthVoterNames.join(', ')}
                </span>
              )}
              {reveal.options
                .filter((o) => !o.isTruth && o.voterIds.length > 0)
                .map((o) => (
                  <span key={o.id} className="pill pill-warn">
                    {o.authorName}: +{o.voterIds.length * 1000}
                  </span>
                ))}
            </div>

            {view.phase === 'reveal' && view.canAdvance ? (
              <div className="action-dock" style={{ marginTop: 'auto' }}>
                <button type="button" className="btn-big" onClick={() => onAction('NEXT_ROUND')}>
                  Next round: {nextReaderName(view)} reads ▶
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <aside className="host-side">
        <div className="card side-card">
          <div className="card-eyebrow">Scoreboard</div>
          <h2 className="card-title">First to 5000 wins</h2>
          <div className="scoreboard" style={{ marginTop: 14 }}>
            {ranked.map((p, index) => {
              const gain = gainById.get(p.id) ?? 0;
              return (
                <div
                  key={p.id}
                  className={`score-row${p.score === leaderScore && p.score > 0 ? ' leader' : ''}`}
                >
                  <span className="score-rank">{index + 1}</span>
                  <span className="score-name">
                    {p.name}{' '}
                    {p.isReader ? (
                      <span className="tag tag-cut" style={{ marginLeft: 4 }}>
                        Reader
                      </span>
                    ) : null}
                  </span>
                  {view.phase === 'answering' && !p.isReader ? (
                    <span className="tiny muted">{p.submitted ? '✓ lied' : 'thinking…'}</span>
                  ) : null}
                  {view.phase === 'voting' && !p.isReader ? (
                    <span className="tiny muted">{p.voted ? '✓ voted' : 'thinking…'}</span>
                  ) : null}
                  {gain > 0 ? <span className="score-gain">+{gain}</span> : null}
                  <span className="score-value">{p.score}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card side-card">
          <div className="card-eyebrow">Scoring</div>
          <div className="stack-sm" style={{ marginTop: 10 }}>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>+1000</strong> for every player who votes for
              your fake answer.
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>+500</strong> for finding the real answer.
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }}>+500</strong> to the Reader when nobody finds
              the truth.
            </p>
            <p className="small muted">
              You can’t vote for your own lie. The Reader rotates every round and doesn’t vote. The
              game ends the moment someone reaches 5000 after a round.
            </p>
          </div>
        </div>
      </aside>
    </div>
  );
}

function nextReaderName(view: BluffHostView): string {
  const index = view.players.findIndex((p) => p.id === view.readerId);
  if (index < 0) return 'next player';
  return view.players[(index + 1) % view.players.length]!.name;
}
