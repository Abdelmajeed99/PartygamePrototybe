import { useEffect, useState } from 'react';
import type { BluffPlayerView } from '../../games/bluff';
import { optionLetter } from '../ui';
import type { PlayerScreenProps } from './props';

const MAX_FAKE_LENGTH = 120;

export function BluffPlayerScreen({ view, action, notify }: PlayerScreenProps<BluffPlayerView>) {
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
      notify('Type a fake answer first.');
      return;
    }
    if (trimmed.length > MAX_FAKE_LENGTH) {
      notify(`Keep it under ${MAX_FAKE_LENGTH} characters.`);
      return;
    }
    setSubmitting(true);
    action('SUBMIT_FAKE', { text: trimmed });
  };

  const header = (
    <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
      <span className="pill pill-muted">Round {view.round}</span>
      <span className="pill pill-accent">Reader: {view.readerName}</span>
      <span className="pill pill-ok">{you ? `${you.score} pts` : 'Spectating'}</span>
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
              <div className="role-kicker">You’re the Reader this round</div>
              <div className="role-name">Read it aloud</div>
              <p>
                Read the question to the table, but don’t reveal the real answer. Everyone else is
                typing a lie — and you get +500 if nobody finds the truth.
              </p>
            </div>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                Question
              </div>
              <div className="q-text">{view.question.question}</div>
              <div className="answer-box" style={{ marginTop: 12 }}>
                <div className="small strong" style={{ color: '#a7f3d0' }}>
                  The real answer — keep it secret!
                </div>
                <div className="a-text">{view.question.answer}</div>
              </div>
            </div>
            <WaitingCard
              title="Lies submitted"
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
            />
            <p className="small muted center-text">
              Once every lie is in, all answers get shuffled with the truth and everyone votes.
            </p>
          </>
        ) : view.canAnswer ? (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                The question
              </div>
              <div className="q-text">{view.question.question}</div>
            </div>
            <div className="player-card">
              <div className="section-label">Your fake answer</div>
              <textarea
                className="input"
                rows={2}
                maxLength={MAX_FAKE_LENGTH}
                value={text}
                placeholder="Type a believable lie…"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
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
                <span className="tiny muted">Make it convincing — you can’t use the real answer.</span>
                <span className="tiny muted">{text.length}/{MAX_FAKE_LENGTH}</span>
              </div>
              <div style={{ marginTop: 12 }}>
                <button type="button" className="btn-big" disabled={submitting} onClick={submitFake}>
                  {submitting ? 'Sending…' : 'Submit my lie'}
                </button>
              </div>
            </div>
            <WaitingCard
              title="Lies submitted"
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
            />
          </>
        ) : (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                The question
              </div>
              <div className="q-text">{view.question.question}</div>
            </div>
            {view.yourAnswer ? (
              <div className="answer-box">
                <div className="small strong" style={{ color: '#a7f3d0' }}>
                  Your lie is in ✓
                </div>
                <div className="a-text">{view.yourAnswer}</div>
              </div>
            ) : null}
            <WaitingCard
              title="Waiting for the other lies"
              done={view.submittedIds.length}
              total={view.answererCount}
              names={answerers.map((p) => ({
                name: p.name,
                done: view.submittedIds.includes(p.id),
              }))}
              footnote="When everyone is in, the real answer joins the pile and you’ll vote for the one you think is true."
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
                The question
              </div>
              <div className="q-text">{view.question.question}</div>
              {view.question.answer ? (
                <div className="answer-box" style={{ marginTop: 12 }}>
                  <div className="small strong" style={{ color: '#a7f3d0' }}>
                    The real answer
                  </div>
                  <div className="a-text">{view.question.answer}</div>
                </div>
              ) : null}
            </div>
            <div className="banner banner-info">
              You’re the Reader — sit tight, no voting for you.
              <small>You get +500 if nobody at the table finds the truth.</small>
            </div>
            <div className="player-card">
              <div className="section-label">Read along — don’t give it away!</div>
              <div className="tap-list">
                {view.options.map((option, index) => (
                  <div key={option.id} className="pick-row">
                    <span className="tap-main">
                      <span className="option-letter" style={{ width: 30, height: 30, fontSize: 14, display: 'inline-grid', marginRight: 10 }}>
                        {optionLetter(index)}
                      </span>
                      {option.text}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <WaitingCard
              title="Ballots in"
              done={view.votedIds.length}
              total={view.voterCount}
              names={answerers.map((p) => ({
                name: p.name,
                done: view.votedIds.includes(p.id),
              }))}
            />
          </>
        ) : (
          <>
            <div className="question-box">
              <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
                The question
              </div>
              <div className="q-text">{view.question.question}</div>
            </div>
            <div className="player-card">
              <h2>Which one is the real answer?</h2>
              <p className="small muted" style={{ marginTop: 6, marginBottom: 12 }}>
                Tap the answer you think is true. You can’t vote for your own lie, and you can change
                your vote until every ballot is in.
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
                        {optionLetter(index)}
                      </span>
                      <span className="tap-main">{option.text}</span>
                      <span className="tap-side">
                        {option.isOwnFake ? 'Your lie' : option.selected ? '✓ Voted' : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            {view.yourVote ? (
              <div className="banner banner-info">
                Vote locked in. Tap a different answer to change it until everyone has voted.
              </div>
            ) : null}
            <WaitingCard
              title="Ballots in"
              done={view.votedIds.length}
              total={view.voterCount}
              names={answerers.map((p) => ({
                name: p.name,
                done: view.votedIds.includes(p.id),
              }))}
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
      parts.push(`${yourFake.voterNames.length} player${yourFake.voterNames.length === 1 ? '' : 's'} fell for your lie (+${yourFake.voterNames.length * 1000})`);
    }
    if (reveal.truthVoterIds.includes(you.id)) parts.push('you found the truth (+500)');
    if (isReader && reveal.readerBonus) parts.push('nobody found the truth (+500)');
    if (parts.length === 0) {
      yourRoundLine = isReader
        ? 'Someone found the truth, so no Reader bonus this round.'
        : 'No points for you this round — get ’em next time.';
    } else {
      yourRoundLine = `${parts.join(' · ')}.`.replace(/^./, (c) => c.toUpperCase());
    }
  }

  return (
    <div className="stack">
      {header}

      {over ? (
        <div className="banner banner-ok" style={{ fontSize: 22 }}>
          🏆 {view.winnerName} wins!
          <small>
            {view.detail}
            {youWon ? ' That’s you — congratulations! 🎉' : ''}
          </small>
        </div>
      ) : (
        <div className="banner banner-info">
          Round {view.round} results are in
          <small>Next round starts on the host screen — stay on this page.</small>
        </div>
      )}

      {reveal ? (
        <>
          {yourRoundLine ? (
            <div className="player-card">
              <div className="section-label">Your round</div>
              <p style={{ fontSize: 16, lineHeight: 1.45, fontWeight: 600 }}>{yourRoundLine}</p>
              {!isReader && you ? (
                <p className="small muted" style={{ marginTop: 6 }}>
                  Your score is now {you.score}.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="question-box">
            <div className="section-label" style={{ color: 'rgba(186,230,253,0.8)' }}>
              The question
            </div>
            <div className="q-text">{reveal.question}</div>
          </div>

          <div className="player-card">
            <div className="section-label">What everyone answered</div>
            <div className="tap-list">
              {reveal.options.map((option, index) => (
                <div key={option.id} className={`reveal-option${option.isTruth ? ' truth' : ''}`}>
                  <span className="option-letter" style={{ width: 34, height: 34, fontSize: 15 }}>
                    {optionLetter(index)}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="reveal-text">{option.text}</div>
                    <div className="tiny muted" style={{ marginTop: 4 }}>
                      {option.isTruth ? '✓ The real answer' : `Lie by ${option.authorName ?? 'Unknown'}`}
                      {' · '}
                      {option.voterNames.length > 0
                        ? `voted by ${option.voterNames.join(', ')}`
                        : 'nobody voted for it'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="player-card">
            <div className="section-label">Points this round</div>
            <div className="stack-sm">
              {reveal.points
                .filter((p) => p.points > 0)
                .map((p) => (
                  <div key={p.playerId} className="row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 650 }}>
                      {p.name}
                      {you && p.playerId === you.id ? ' (you)' : ''}
                    </span>
                    <span style={{ color: 'var(--ok)', fontWeight: 800 }}>+{p.points}</span>
                  </div>
                ))}
              {reveal.points.every((p) => p.points === 0) ? (
                <span className="small muted">No points were scored this round.</span>
              ) : null}
            </div>
            <p className="tiny muted" style={{ marginTop: 10 }}>
              {reveal.readerBonus
                ? `Nobody found the truth — Reader ${view.readerName} earned +500.`
                : `Truth found by ${reveal.truthVoterNames.join(', ')} (+500 each).`}
            </p>
          </div>
        </>
      ) : null}

      <div className="player-card">
        <div className="section-label">{over ? 'Final scores' : 'Scores so far'}</div>
        <div className="scoreboard">
          {ranked.map((p, index) => (
            <div
              key={p.id}
              className={`score-row${you && p.id === you.id ? ' you' : ''}${over && p.id === view.winnerId ? ' leader' : ''}`}
            >
              <span className="score-rank">{index + 1}</span>
              <span className="score-name">
                {p.name}
                {p.id === view.readerId ? ' · Reader' : ''}
              </span>
              <span className="score-value">{p.score}</span>
            </div>
          ))}
        </div>
        {over ? (
          <p className="small muted" style={{ marginTop: 10 }}>
            Game over — the host will start a new room to play again.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function WaitingCard({
  title,
  done,
  total,
  names,
  footnote,
}: {
  title: string;
  done: number;
  total: number;
  names: { name: string; done: boolean }[];
  footnote?: string;
}) {
  const pct = total > 0 ? (done / total) * 100 : 0;
  return (
    <div className="player-card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
        <span className="section-label" style={{ marginBottom: 0 }}>
          {title}
        </span>
        <span className="strong" style={{ fontSize: 15 }}>
          {done} / {total}
        </span>
      </div>
      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="name-chips" style={{ marginTop: 10 }}>
        {names.map((n, index) => (
          <span key={`${index}-${n.name}`} className={`name-chip ${n.done ? 'done' : 'waiting'}`}>
            {n.done ? '✓ ' : '… '}
            {n.name}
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
