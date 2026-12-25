import type { BluffHostView } from '../../games/bluff';
import type { SessionScoreboard as SessionScoreboardData } from '../../shared/protocol';
import { useLocale } from '../../i18n';
import { ColorDot, ForwardIcon, SessionScoreboard, optionLetter } from '../ui';

export function BluffHostBoard({
  view,
  onAction,
  colors,
  session,
}: {
  view: BluffHostView;
  deadline: number | null;
  offset: number;
  onAction: (type: string, payload?: Record<string, unknown>) => void;
  colors?: Record<string, string>;
  session?: SessionScoreboardData | null;
}) {
  const { t, n, locale } = useLocale();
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
                <div className="card-eyebrow">
                  {t('bluffHost.roundEyebrowAnswering', { round: view.round })}
                </div>
                <h1 className="phase-title">{t('bluffHost.questionIs')}</h1>
              </div>
              <span className="pill pill-accent" dir="auto">
                <bdi>{t('bluffHost.readerPill', { name: view.readerName })}</bdi>
              </span>
            </div>
            <div className="question-card" dir="auto">
              <bdi>{t('bluffHost.quoted', { question: view.question.question })}</bdi>
            </div>
            <p className="stage-lead">
              {t('bluffHost.answeringLeadBefore')}{' '}
              <strong>
                <bdi>{view.readerName}</bdi>
              </strong>{' '}
              {t('bluffHost.answeringLeadAfter')}
            </p>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">{t('bluffHost.liesSubmitted')}</span>
                <bdi className="strong">
                  {n(view.submittedCount)} / {n(view.answererCount)}
                </bdi>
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
                    <ColorDot color={colors?.[p.id]} />
                    <bdi>{p.name}</bdi>
                  </span>
                );
              })}
            </div>
            <p className="stage-note">{t('bluffHost.answeringNote')}</p>
          </>
        )}

        {view.phase === 'voting' && view.question && view.options && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">
                  {t('bluffHost.roundEyebrowVoting', { round: view.round })}
                </div>
                <h1 className="phase-title">{t('bluffHost.whichTruth')}</h1>
              </div>
              <span className="pill pill-accent" dir="auto">
                <bdi>{t('bluffHost.readerPill', { name: view.readerName })}</bdi>
              </span>
            </div>
            <p className="stage-lead" dir="auto">
              <bdi>{t('bluffHost.quoted', { question: view.question.question })}</bdi>
            </p>
            <div className="options-grid">
              {view.options.map((option, index) => (
                <div key={option.id} className="option-card">
                  <span className="option-letter">{optionLetter(index, locale)}</span>
                  <span className="option-text" dir="auto">
                    {option.text}
                  </span>
                </div>
              ))}
            </div>
            <div>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
                <span className="small muted strong">{t('bluffHost.ballotsIn')}</span>
                <bdi className="strong">
                  {n(view.votedCount)} / {n(view.voterCount)}
                </bdi>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${view.voterCount ? (view.votedCount / view.voterCount) * 100 : 0}%`,
                  }}
                />
              </div>
              <p className="small muted" style={{ marginTop: 8 }} dir="auto">
                <bdi>
                  {t(
                    view.remainingVoters === 1
                      ? 'common.ballotsRemaining_one'
                      : 'common.ballotsRemaining_other',
                    { count: view.remainingVoters },
                  )}
                </bdi>
              </p>
            </div>
            <div className="name-chips">
              {answerers.map((p) => {
                const done = view.votedNames.includes(p.name);
                return (
                  <span key={p.id} className={`name-chip ${done ? 'done' : 'waiting'}`}>
                    {done ? '✓ ' : '… '}
                    <ColorDot color={colors?.[p.id]} />
                    <bdi>{p.name}</bdi>
                  </span>
                );
              })}
            </div>
            <p className="stage-note">{t('bluffHost.votingNote')}</p>
          </>
        )}

        {(view.phase === 'reveal' || view.phase === 'over') && reveal && (
          <>
            <div className="phase-head">
              <div>
                <div className="card-eyebrow">
                  {view.phase === 'over'
                    ? t('bluffHost.gameOver')
                    : t('bluffHost.roundReveal', { round: view.round })}
                </div>
                <h1 className="phase-title" dir="auto">
                  {view.phase === 'over' ? (
                    <bdi>{t('bluffHost.winnerTitle', { name: view.winnerName ?? t('common.unknown') })}</bdi>
                  ) : (
                    t('bluffHost.truthComesOut')
                  )}
                </h1>
              </div>
              {view.phase === 'over' ? (
                <span className="pill pill-ok">{t('bluffHost.firstTo', { target: 5000 })}</span>
              ) : null}
            </div>

            {view.phase === 'over' ? (
              <div className="banner banner-ok">
                <bdi>{view.detail}</bdi>
                <small>{t('bluffHost.playAgainNote')}</small>
              </div>
            ) : null}

            <p className="stage-lead" dir="auto">
              <bdi>{t('bluffHost.quoted', { question: reveal.question })}</bdi>
            </p>
            <div className="options-grid">
              {reveal.options.map((option, index) => (
                <div key={option.id} className={`option-card${option.isTruth ? ' truth' : ''}`}>
                  <span className="option-letter">{optionLetter(index, locale)}</span>
                  <span className="option-text" dir="auto">
                    {option.text}
                  </span>
                  <span className="option-meta">
                    <span className="meta-strong" dir="auto">
                      {option.isTruth
                        ? t('bluffHost.truthTag')
                        : t('bluffHost.lieBy', {
                            name: option.authorName ?? t('common.unknown'),
                          })}
                    </span>
                    <span dir="auto">
                      {option.voterNames.length > 0
                        ? t('bluffHost.votedBy', {
                            names: option.voterNames.join(t('common.listSeparator')),
                          })
                        : t('bluffHost.nobodyVoted')}
                    </span>
                  </span>
                </div>
              ))}
            </div>

            <div className="name-chips">
              {reveal.readerBonus ? (
                <span className="pill pill-accent" dir="auto">
                  {t('bluffHost.readerBonusPill', { name: view.readerName, points: 500 })}
                </span>
              ) : (
                <span className="pill pill-ok" dir="auto">
                  {t('bluffHost.foundTruthPill', {
                    names: reveal.truthVoterNames.join(t('common.listSeparator')),
                    points: 500,
                  })}
                </span>
              )}
              {reveal.options
                .filter((o) => !o.isTruth && o.voterIds.length > 0)
                .map((o) => (
                  <span key={o.id} className="pill pill-warn" dir="auto">
                    {t('bluffHost.fakeVotesPill', {
                      name: o.authorName ?? t('common.unknown'),
                      points: o.voterIds.length * 1000,
                    })}
                  </span>
                ))}
            </div>

            {view.phase === 'reveal' && view.canAdvance ? (
              <div className="action-dock" style={{ marginTop: 'auto' }}>
                <button type="button" className="btn-big" onClick={() => onAction('NEXT_ROUND')}>
                  {t('bluffHost.nextRound', {
                    name: nextReaderName(view, t('bluffHost.nextPlayer')),
                  })}{' '}
                  <ForwardIcon />
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <aside className="host-side">
        <div className="card side-card">
          <div className="card-eyebrow">{t('bluffHost.scoreboard')}</div>
          <h2 className="card-title">{t('bluffHost.firstToWins', { target: 5000 })}</h2>
          <div className="scoreboard" style={{ marginTop: 14 }}>
            {ranked.map((p, index) => {
              const gain = gainById.get(p.id) ?? 0;
              return (
                <div
                  key={p.id}
                  className={`score-row${p.score === leaderScore && p.score > 0 ? ' leader' : ''}`}
                >
                  <span className="score-rank">{n(index + 1)}</span>
                  <span className="score-name">
                    <ColorDot color={colors?.[p.id]} />
                    <bdi>{p.name}</bdi>
                    {p.isReader ? (
                      <span className="tag tag-cut" style={{ marginInlineStart: 4 }}>
                        {t('bluffHost.readerTag')}
                      </span>
                    ) : null}
                  </span>
                  {view.phase === 'answering' && !p.isReader ? (
                    <span className="tiny muted">
                      {p.submitted ? t('bluffHost.statusLied') : t('bluffHost.statusThinking')}
                    </span>
                  ) : null}
                  {view.phase === 'voting' && !p.isReader ? (
                    <span className="tiny muted">
                      {p.voted ? t('bluffHost.statusVoted') : t('bluffHost.statusThinking')}
                    </span>
                  ) : null}
                  {gain > 0 ? (
                    <span className="score-gain" dir="ltr">
                      +{n(gain)}
                    </span>
                  ) : null}
                  <span className="score-value">{n(p.score)}</span>
                </div>
              );
            })}
          </div>
        </div>

        {view.phase === 'over' && session && session.gamesPlayed > 0 ? (
          <SessionScoreboard session={session} colors={colors} className="card side-card" />
        ) : null}

        <div className="card side-card">
          <div className="card-eyebrow">{t('bluffHost.scoring')}</div>
          <div className="stack-sm" style={{ marginTop: 10 }}>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }} dir="ltr">
                +{n(1000)}
              </strong>{' '}
              {t('bluffHost.scoreFakeRule')}
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }} dir="ltr">
                +{n(500)}
              </strong>{' '}
              {t('bluffHost.scoreTruthRule')}
            </p>
            <p className="small muted">
              <strong style={{ color: 'var(--text)' }} dir="ltr">
                +{n(500)}
              </strong>{' '}
              {t('bluffHost.scoreReaderRule')}
            </p>
            <p className="small muted">{t('bluffHost.scoringNote')}</p>
          </div>
        </div>
      </aside>
    </div>
  );
}

function nextReaderName(view: BluffHostView, fallback: string): string {
  const index = view.players.findIndex((p) => p.id === view.readerId);
  if (index < 0) return fallback;
  return view.players[(index + 1) % view.players.length]!.name;
}
