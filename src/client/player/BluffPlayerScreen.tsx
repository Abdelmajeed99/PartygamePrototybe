import { useEffect, useState } from 'react';
import type { BluffPlayerView } from '../../games/bluff';
import { useLocale } from '../../i18n';
import { ColorDot, SessionScoreboard, optionLetter } from '../ui';
import type { PlayerScreenProps } from './props';

const MAX_FAKE_LENGTH = 120;

export function BluffPlayerScreen({
  view,
  action,
  notify,
  colors,
  session,
}: PlayerScreenProps<BluffPlayerView>) {
  const { t, n, locale } = useLocale();
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const you = view.you;
  const isReader = you?.isReader ?? false;

  // A fresh round starts with an empty input.
  useEffect(() => {
    setText('');
  }, [view.round]);

  // Re-enable the submit button as soon as the server answers with a new view,
  // with a fallback in case the move was rejected (no new view arrives).
  useEffect(() => {
    setSubmitting(false);
  }, [view]);
  useEffect(() => {
    if (!submitting) return;
    const timer = window.setTimeout(() => setSubmitting(false), 1800);
    return () => window.clearTimeout(timer);
  }, [submitting]);

  const answerers = view.players.filter((p) => p.id !== view.readerId);
  const submitFake = () => {
    if (submitting) return;
    const trimmed = text.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      notify(t('bluffPlayer.errorTypeFirst'));
      return;
    }
    if (trimmed.length > MAX_FAKE_LENGTH) {
      notify(t('bluffPlayer.errorTooLong', { max: MAX_FAKE_LENGTH }));
      return;
    }
    setSubmitting(true);
    action('SUBMIT_FAKE', { text: trimmed });
  };

  const header = (
    <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
      <span className="pill pill-muted">{t('bluffPlayer.roundPill', { round: view.round })}</span>
      <span className="pill pill-accent pill-with-dot" dir="auto">
        <ColorDot color={colors?.[view.readerId]} />
        <bdi>{t('bluffHost.readerPill', { name: view.readerName })}</bdi>
      </span>
      <span className="pill pill-ok">
        {you ? t('bluffPlayer.pointsPill', { score: you.score }) : t('common.spectating')}
      </span>
    </div>
  );

  /* --------------------------- ANSWERING --------------------------- */
  if (view.phase === 'answering' && view.question) {
    return (
      <div className="stack">
        {header}

        {isReader ? (
          <>
            <div className="role-card crew">
              <div className="role-kicker">{t('bluffPlayer.readerKicker')}</div>
              <div className="role-name">{t('bluffPlayer.readAloud')}</div>
              <p>{t('bluffPlayer.readerBlurb', { points: 500 })}</p>
            </div>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                {t('bluffPlayer.questionLabel')}
              </div>
              <div className="q-text" dir="auto">
                {view.question.question}
              </div>
              <div className="answer-box" style={{ marginTop: 12 }}>
                <div className="small strong" style={{ color: '#a7f3d0' }}>
                  {t('bluffPlayer.realAnswerSecret')}
                </div>
                <div className="a-text" dir="auto">
                  {view.question.answer}
                </div>
              </div>
            </div>
            <WaitingCard
              title={t('bluffHost.liesSubmitted')}
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                id: p.id,
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
              colors={colors}
            />
            <p className="small muted center-text">{t('bluffPlayer.onceLiesIn')}</p>
          </>
        ) : view.canAnswer ? (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                {t('bluffPlayer.theQuestion')}
              </div>
              <div className="q-text" dir="auto">
                {view.question.question}
              </div>
            </div>
            <div className="player-card">
              <div className="section-label">{t('bluffPlayer.yourFakeAnswer')}</div>
              <textarea
                className="input"
                rows={2}
                maxLength={MAX_FAKE_LENGTH}
                value={text}
                placeholder={t('bluffPlayer.fakePlaceholder')}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
                dir="auto"
                style={{ resize: 'none', lineHeight: 1.35 }}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    submitFake();
                  }
                }}
              />
              <div className="row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
                <span className="tiny muted">{t('bluffPlayer.fakeHint')}</span>
                <bdi className="tiny muted">
                  {n(text.length)}/{n(MAX_FAKE_LENGTH)}
                </bdi>
              </div>
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn-big" disabled={submitting} onClick={submitFake}>
                  {submitting ? t('bluffPlayer.sending') : t('bluffPlayer.submitLie')}
                </button>
              </div>
            </div>
            <WaitingCard
              title={t('bluffHost.liesSubmitted')}
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                id: p.id,
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
              colors={colors}
            />
          </>
        ) : (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                {t('bluffPlayer.theQuestion')}
              </div>
              <div className="q-text" dir="auto">
                {view.question.question}
              </div>
            </div>
            {view.yourAnswer ? (
              <div className="answer-box">
                <div className="small strong" style={{ color: '#a7f3d0' }}>
                  {t('bluffPlayer.lieIn')}
                </div>
                <div className="a-text" dir="auto">
                  {view.yourAnswer}
                </div>
              </div>
            ) : null}
            <WaitingCard
              title={t('bluffPlayer.waitingOtherLies')}
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                id: p.id,
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
              footnote={t('bluffPlayer.waitingOtherLiesNote')}
              colors={colors}
            />
          </>
        )}
      </div>
    );
  }

  /* ----------------------------- VOTING ---------------------------- */
  if (view.phase === 'voting' && view.question && view.options) {
    return (
      <div className="stack">
        {header}

        {isReader ? (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                {t('bluffPlayer.theQuestion')}
              </div>
              <div className="q-text" dir="auto">
                {view.question.question}
              </div>
              {view.question.answer ? (
                <div className="answer-box" style={{ marginTop: 12 }}>
                  <div className="small strong" style={{ color: '#a7f3d0' }}>
                    {t('bluffPlayer.realAnswer')}
                  </div>
                  <div className="a-text" dir="auto">
                    {view.question.answer}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="banner banner-info">
              {t('bluffPlayer.readerSitTight')}
              <small>{t('bluffPlayer.readerSitTightSmall', { points: 500 })}</small>
            </div>
            <div className="player-card">
              <div className="section-label">{t('bluffPlayer.readAlong')}</div>
              <div className="tap-list">
                {view.options.map((option, index) => (
                  <div key={option.id} className="pick-row">
                    <span className="tap-main">
                      <span
                        className="option-letter"
                        style={{
                          width: 30,
                          height: 30,
                          fontSize: 14,
                          display: 'inline-grid',
                          marginInlineEnd: 10,
                        }}
                      >
                        {optionLetter(index, locale)}
                      </span>
                      {option.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <WaitingCard
              title={t('bluffHost.ballotsIn')}
              done={view.votedIds.length}
              total={view.voterCount}
              remaining={view.remainingVoters}
              names={answerers.map((p) => ({
                id: p.id,
                name: p.name,
                done: view.votedIds.includes(p.id),
              }))}
              colors={colors}
            />
          </>
        ) : (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                {t('bluffPlayer.theQuestion')}
              </div>
              <div className="q-text" dir="auto">
                {view.question.question}
              </div>
            </div>
            <div className="player-card">
              <h2>{t('bluffPlayer.whichReal')}</h2>
              <p className="small muted" style={{ marginTop: 6, marginBottom: 12 }}>
                {t('bluffPlayer.voteBlurb')}
              </p>
              <div className="tap-list">
                {view.options.map((option, index) => {
                  const classes = [
                    'tap-btn',
                    option.selected ? 'selected' : '',
                    option.isOwnFake ? 'muted-option' : '',
                  ]
                    .filter(Boolean)
                    .join(' ');
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={classes}
                      disabled={option.isOwnFake || option.selected}
                      aria-pressed={option.selected}
                      onClick={() => action('VOTE', { optionId: option.id })}
                    >
                      <span className="option-letter" style={{ width: 32, height: 32, fontSize: 15 }}>
                        {optionLetter(index, locale)}
                      </span>
                      <span className="tap-main">
                        {option.text}
                      </span>
                      <span className="tap-side">
                        {option.isOwnFake
                          ? t('bluffPlayer.yourLie')
                          : option.selected
                            ? t('bluffPlayer.voted')
                            : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {view.yourVote ? (
              <div className="banner banner-info">{t('bluffPlayer.voteLocked')}</div>
            ) : null}
            <WaitingCard
              title={t('bluffHost.ballotsIn')}
              done={view.votedIds.length}
              total={view.voterCount}
              remaining={view.remainingVoters}
              names={answerers.map((p) => ({
                id: p.id,
                name: p.name,
                done: view.votedIds.includes(p.id),
              }))}
              colors={colors}
            />
          </>
        )}
      </div>
    );
  }

  /* ------------------------ REVEAL / GAME OVER ---------------------- */
  const reveal = view.reveal;
  const ranked = [...view.players].sort((a, b) => b.score - a.score);
  const over = view.phase === 'over';
  const youWon = over && you !== null && view.winnerId === you.id;

  let yourRoundLine: string | null = null;
  if (reveal && you) {
    const parts: string[] = [];
    const yourFake = reveal.options.find((o) => o.authorId === you.id);
    if (yourFake && yourFake.voterNames.length > 0) {
      const count = yourFake.voterNames.length;
      parts.push(
        t(count === 1 ? 'bluffPlayer.fellForLie_one' : 'bluffPlayer.fellForLie_other', {
          count,
          points: count * 1000,
        }),
      );
    }
    if (reveal.truthVoterIds.includes(you.id)) {
      parts.push(t('bluffPlayer.foundTruthPart', { points: 500 }));
    }
    if (isReader && reveal.readerBonus) {
      parts.push(t('bluffPlayer.readerBonusPart', { points: 500 }));
    }
    if (parts.length === 0) {
      yourRoundLine = isReader ? t('bluffPlayer.noReaderBonus') : t('bluffPlayer.noPoints');
    } else {
      yourRoundLine = `${parts.join(t('common.partSeparator'))}.`;
    }
  }

  return (
    <div className="stack">
      {header}

      {over ? (
        <div className="banner banner-ok" style={{ fontSize: 22 }}>
          <bdi>{t('bluffPlayer.winnerBanner', { name: view.winnerName ?? t('common.unknown') })}</bdi>
          <small>
            <bdi>{view.detail}</bdi>
            {youWon ? <> {t('bluffPlayer.congrats')}</> : null}
          </small>
        </div>
      ) : (
        <div className="banner banner-info">
          {t('bluffPlayer.resultsIn', { round: view.round })}
          <small>{t('bluffPlayer.resultsInSmall')}</small>
        </div>
      )}

      {reveal ? (
        <>
          {isReader ? (
            <div className="banner banner-info">
              {reveal.readerBonus
                ? t('bluffPlayer.readerRevealEarned', { points: 500 })
                : t('bluffPlayer.readerRevealNoBonus')}
            </div>
          ) : null}
          {yourRoundLine ? (
            <div className="player-card">
              <div className="section-label">{t('bluffPlayer.yourRound')}</div>
              <p style={{ fontSize: 16, lineHeight: 1.45, fontWeight: 600 }} dir="auto">
                {yourRoundLine}
              </p>
              {!isReader && you ? (
                <p className="small muted" style={{ marginTop: 6 }}>
                  {t('bluffPlayer.scoreNow', { score: you.score })}
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="question-box">
            <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
              {t('bluffPlayer.theQuestion')}
            </div>
            <div className="q-text" dir="auto">
              {reveal.question}
            </div>
          </div>

          <div className="player-card">
            <div className="section-label">{t('bluffPlayer.whatEveryone')}</div>
            <div className="tap-list">
              {reveal.options.map((option, index) => (
                <div key={option.id} className={`reveal-option${option.isTruth ? ' truth' : ''}`}>
                  <span className="option-letter" style={{ width: 34, height: 34, fontSize: 15 }}>
                    {optionLetter(index, locale)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="reveal-text" dir="auto">
                      {option.text}
                    </div>
                    <div className="tiny muted" style={{ marginTop: 4 }} dir="auto">
                      {option.isTruth
                        ? t('bluffPlayer.realAnswerTag')
                        : t('bluffHost.lieBy', {
                            name: option.authorName ?? t('common.unknown'),
                          })}
                      {t('common.partSeparator')}
                      {option.voterNames.length > 0
                        ? t('bluffPlayer.votedByLower', {
                            names: option.voterNames.join(t('common.listSeparator')),
                          })
                        : t('bluffPlayer.nobodyVotedIt')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="player-card">
            <div className="section-label">{t('bluffPlayer.pointsThisRound')}</div>
            <div className="stack-sm">
              {reveal.points
                .filter((p) => p.points > 0)
                .map((p) => (
                  <div key={p.playerId} className="row" style={{ justifyContent: 'space-between' }}>
                    <span
                      style={{
                        fontWeight: 650,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                      }}
                    >
                      <ColorDot color={colors?.[p.playerId]} />
                      <bdi>{p.name}</bdi>
                      {you && p.playerId === you.id ? t('common.youSuffix') : ''}
                    </span>
                    <bdi dir="ltr" style={{ color: 'var(--ok)', fontWeight: 800 }}>
                      +{n(p.points)}
                    </bdi>
                  </div>
                ))}
              {reveal.points.every((p) => p.points === 0) ? (
                <span className="small muted">{t('bluffPlayer.noPointsRound')}</span>
              ) : null}
            </div>
            <p className="tiny muted" style={{ marginTop: 10 }} dir="auto">
              {reveal.readerBonus
                ? t('bluffPlayer.readerEarned', { name: view.readerName, points: 500 })
                : t('bluffPlayer.truthFoundBy', {
                    names: reveal.truthVoterNames.join(t('common.listSeparator')),
                    points: 500,
                  })}
            </p>
          </div>
        </>
      ) : null}

      <div className="player-card">
        <div className="section-label">
          {over ? t('bluffPlayer.finalScores') : t('bluffPlayer.scoresSoFar')}
        </div>
        <div className="scoreboard">
          {ranked.map((p, index) => (
            <div
              key={p.id}
              className={`score-row${you && p.id === you.id ? ' you' : ''}${over && p.id === view.winnerId ? ' leader' : ''}`}
            >
              <span className="score-rank">{n(index + 1)}</span>
              <span className="score-name">
                <ColorDot color={colors?.[p.id]} />
                <bdi>{p.name}</bdi>
                {p.id === view.readerId ? t('bluffPlayer.readerSuffix') : ''}
              </span>
              <span className="score-value">{n(p.score)}</span>
            </div>
          ))}
        </div>
        {over ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            {t('bluffPlayer.overNote')}
          </p>
        ) : null}
      </div>

      {over ? <SessionScoreboard session={session} colors={colors} className="player-card" /> : null}
    </div>
  );
}

function WaitingCard({
  title,
  done,
  total,
  names,
  footnote,
  remaining,
  colors,
}: {
  title: string;
  done: number;
  total: number;
  names: { id: string; name: string; done: boolean }[];
  footnote?: string;
  remaining?: number;
  colors?: Record<string, string>;
}) {
  const { t, n } = useLocale();
  const pct = total > 0 ? (done / total) * 100 : 0;
  return (
    <div className="player-card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="section-label" style={{ marginBottom: 0 }}>
          {title}
        </span>
        <bdi className="strong" style={{ fontSize: 15 }}>
          {n(done)} / {n(total)}
        </bdi>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      {remaining !== undefined ? (
        <p className="small muted" style={{ marginTop: 8 }}>
          {t(
            remaining === 1 ? 'common.ballotsRemaining_one' : 'common.ballotsRemaining_other',
            { count: remaining },
          )}
        </p>
      ) : null}
      <div className="name-chips" style={{ marginTop: 10 }}>
        {names.map((entry) => (
          <span
            key={entry.id}
            className={`name-chip ${entry.done ? 'done' : 'waiting'}`}
          >
            {entry.done ? '✓ ' : '… '}
            <ColorDot color={colors?.[entry.id]} />
            <bdi>{entry.name}</bdi>
          </span>
        ))}
      </div>
      {footnote ? (
        <p className="small muted" style={{ marginTop: 10 }}>
          {footnote}
        </p>
      ) : null}
    </div>
  );
}
