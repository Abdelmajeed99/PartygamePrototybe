import type React from 'react';
import type {
  SignalDayView,
  SignalPlayerView,
  SignalPublicPlayer,
  SignalRole,
  SignalVoteResultView,
} from '../../games/signal-lost';
import { Countdown } from '../ui';
import type { PlayerScreenProps } from './props';

function roleTitle(role: SignalRole): string {
  if (role === 'compromised') return 'Compromised';
  if (role === 'medic') return 'Medic';
  return 'Crew';
}

function roleBlurb(role: SignalRole): string {
  if (role === 'compromised') {
    return 'You’re a saboteur hiding among the Crew. Each night, agree with your fellow saboteurs on one Crew-side player to cut off. By day, blend in.';
  }
  if (role === 'medic') {
    return 'You’re secretly on the Crew. Each night you may protect one player from being cut off — even yourself. If you’re ejected, nobody can block the cut.';
  }
  return 'You’re Crew. You have no night action — talk, listen, and vote out the Compromised before they outnumber you.';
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
      <span className="section-label" style={{ marginBottom: 0 }}>
        {label}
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
}: {
  players: SignalPublicPlayer[];
  youId: string;
  showRoles: boolean;
  selectedId?: string | null;
  onPick?: (id: string) => void;
  votedIds?: string[];
  emptyText?: string;
}) {
  if (players.length === 0) {
    return <p className="small muted">{emptyText ?? 'Nobody available.'}</p>;
  }
  return (
    <div className="tap-list">
      {players.map((p) => {
        const selected = selectedId === p.id;
        const labels: string[] = [];
        if (p.id === youId) labels.push('You');
        if (showRoles && p.role) labels.push(roleTitle(p.role));
        if (p.cutOff) labels.push('Cut off');
        if (!p.alive) labels.push('Ejected');
        if (votedIds?.includes(p.id)) labels.push('Voted ✓');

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
              <span className="tap-main">{p.name}</span>
              <span className="tap-side">{selected ? '✓ Picked' : labels.join(' · ')}</span>
            </button>
          );
        }
        return (
          <div key={p.id} className={`pick-row${p.alive ? '' : ' dead'}`}>
            <span className="tap-main">{p.name}</span>
            <span className="tap-side">{selected ? '✓ Your vote' : labels.join(' · ')}</span>
          </div>
        );
      })}
    </div>
  );
}

function LastVoteLine({ lastVote }: { lastVote: SignalVoteResultView }) {
  if (lastVote.ejectedName) {
    return (
      <>
        <strong>{lastVote.ejectedName}</strong> was ejected — they were{' '}
        <strong className={`role-text-${lastVote.role ?? 'crew'}`}>
          {lastVote.role ? roleTitle(lastVote.role) : 'Unknown'}
        </strong>
        .
      </>
    );
  }
  if (lastVote.tie) return <>The vote was tied — nobody was ejected.</>;
  return <>No votes were cast — nobody was ejected.</>;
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
  if (day.scattered) {
    return (
      <div className="banner banner-warn">
        The Compromised couldn’t agree — nobody was cut off last night.
        <small>The night was scattered. Everyone is still in the game.</small>
      </div>
    );
  }
  if (day.blocked) {
    return (
      <div className="banner banner-ok">
        Someone tried to cut off <strong>{nameOf(day.attemptedCutId)}</strong> — but the Medic
        blocked it!
        <small>Nobody was cut off. Everyone can vote today.</small>
      </div>
    );
  }
  if (day.cutOffId) {
    const isYou = day.cutOffId === youId;
    return (
      <div className="banner banner-danger">
        <strong>{nameOf(day.cutOffId)}</strong> was cut off last night.
        <small>
          {isYou
            ? 'That’s you — you can’t vote today, but you’re still in the game and can still be voted for.'
            : 'They can’t vote today, but they’re still in the game.'}
        </small>
      </div>
    );
  }
  return (
    <div className="banner banner-neutral">
      A quiet night — nobody was cut off.
      <small>Everyone can vote today.</small>
    </div>
  );
}

export function SignalPlayerScreen({ view, deadline, offset, action }: PlayerScreenProps<SignalPlayerView>) {
  const { you, night, vote } = view;
  const nameOf = (id: string | null): string =>
    id ? (view.players.find((p) => p.id === id)?.name ?? 'Unknown') : 'Unknown';
  const alive = view.players.filter((p) => p.alive);
  const showRoles = view.rolesRevealed;
  const phaseLabel =
    view.phase === 'night'
      ? `Night · Round ${view.round}`
      : view.phase === 'day'
        ? `Day · Round ${view.round}`
        : view.phase === 'vote'
          ? `Vote · Round ${view.round}`
          : 'Game over';

  /* ----------------------------- OVER ----------------------------- */
  if (view.phase === 'over') {
    const youCompromised = you.role === 'compromised';
    const crewWon = view.winner === 'crew';
    const won = youCompromised !== crewWon;
    return (
      <div className="stack">
        <div className={`banner ${won ? 'banner-ok' : 'banner-danger'}`} style={{ fontSize: 21 }}>
          {crewWon ? '🛰️ Crew wins!' : '📡 Compromised win!'}
          <small>{view.detail}</small>
        </div>
        <div className="player-card">
          <div className="section-label">Your result</div>
          <p style={{ fontSize: 18, lineHeight: 1.4, fontWeight: 650 }}>
            {won
              ? `You were ${roleTitle(you.role)} — you’re on the winning side! 🎉`
              : `You were ${roleTitle(you.role)} — the other side won this time.`}
          </p>
          {view.lastVote ? (
            <p className="small muted" style={{ marginTop: 8 }}>
              <strong>Final vote:</strong> <LastVoteLine lastVote={view.lastVote} />
            </p>
          ) : null}
          <p className="small muted" style={{ marginTop: 8 }}>
            Every role is revealed below. The host will start a new room to play again.
          </p>
        </div>
        <div className="player-card">
          <div className="section-label">All roles</div>
          <Roster players={view.players} youId={you.id} showRoles />
        </div>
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
              You’re spectating this round.
            </p>
            <p className="small muted" style={{ marginTop: 6 }}>
              The Compromised are choosing a target and the Medic may protect someone. You can see
              everyone’s role below.
            </p>
          </div>
          {view.lastVote ? (
            <div className="banner banner-neutral">
              <span className="tiny muted strong">LAST VOTE</span>
              <br />
              <LastVoteLine lastVote={view.lastVote} />
            </div>
          ) : null}
          <div className="player-card">
            <div className="section-label">Players</div>
            <Roster players={view.players} youId={you.id} showRoles={showRoles} />
          </div>
        </>
      );
    } else if (isCompromised) {
      const teammates = night.teammates ?? [];
      const teammateIds = new Set(teammates.map((t) => t.id));
      const targets = alive.filter((p) => p.id !== you.id && !teammateIds.has(p.id));
      const pickedName = nameOf(night.yourPick);
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <h2 style={{ marginTop: 8 }}>Who do you cut off?</h2>
            <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
              Pick a Crew-side player. With two saboteurs, you both have to pick the same target — if
              you disagree, the cut scatters and nobody is cut off.
            </p>
          </div>

          {teammates.length > 0 ? (
            <div className="player-card">
              <div className="section-label">Your fellow saboteur{teammates.length > 1 ? 's' : ''}</div>
              <div className="stack-sm">
                {teammates.map((t) => (
                  <div
                    key={t.id}
                    className="row"
                    style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}
                  >
                    <span style={{ fontWeight: 700, fontSize: 17 }}>{t.name}</span>
                    <span className="small muted" style={{ textAlign: 'right' }}>
                      {!t.alive ? 'ejected' : t.pick ? `picks ${nameOf(t.pick)}` : 'thinking…'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {night.yourPick ? (
            <div className="banner banner-info">
              Your pick: <strong>{pickedName}</strong>
              <small>Tap someone else to change it. If everyone agrees, the night ends early.</small>
            </div>
          ) : (
            <div className="banner banner-neutral">
              Tap a player to choose tonight’s target.
              <small>You can change your pick until the night resolves.</small>
            </div>
          )}

          <div className="player-card">
            <div className="section-label">Choose a target</div>
            <Roster
              players={targets}
              youId={you.id}
              showRoles={false}
              selectedId={night.yourPick}
              onPick={(id) => action('PICK_TARGET', { targetId: id })}
              emptyText="No Crew-side targets are left alive."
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
            <h2 style={{ marginTop: 8 }}>Who do you protect tonight?</h2>
            <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
              If the Compromised target the player you choose, the cut is blocked. You may protect
              yourself. You can change your choice until the night resolves.
            </p>
          </div>
          {night.yourPick ? (
            <div className="banner banner-ok">
              You’re protecting <strong>{pickedName}</strong>.
              <small>Tap someone else to change it.</small>
            </div>
          ) : (
            <div className="banner banner-neutral">
              Tap a player to protect them.
              <small>If the saboteurs pick the same person, nobody is cut off.</small>
            </div>
          )}
          <div className="player-card">
            <div className="section-label">Protect someone</div>
            <Roster
              players={alive}
              youId={you.id}
              showRoles={false}
              selectedId={night.yourPick}
              onPick={(id) => action('PROTECT', { targetId: id })}
            />
          </div>
        </>
      );
    } else {
      nightBody = (
        <>
          <div className="player-card">
            <PhaseHeader label={phaseLabel} deadline={deadline} offset={offset} />
            <h2 style={{ marginTop: 8 }}>Night falls 🌙</h2>
            <p style={{ marginTop: 8, fontSize: 15, lineHeight: 1.5, color: 'var(--muted)' }}>
              The Compromised are choosing someone to cut off. The Medic might block it. Keep your
              eyes on your own phone — you’ll see what happened in the morning.
            </p>
          </div>
          {view.lastVote ? (
            <div className="banner banner-neutral">
              <span className="tiny muted strong">LAST VOTE</span>
              <br />
              <LastVoteLine lastVote={view.lastVote} />
            </div>
          ) : null}
          <div className="player-card">
            <div className="section-label">Players</div>
            <Roster players={view.players} youId={you.id} showRoles={false} />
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
            <span className="tiny muted strong">LAST VOTE</span>
            <br />
            <LastVoteLine lastVote={view.lastVote} />
          </div>
        ) : null}
        <div className="player-card">
          <div className="section-label">What now?</div>
          <p style={{ fontSize: 15, lineHeight: 1.5 }}>
            {view.spectator
              ? 'You’re spectating. Watch the debate — everyone’s role is listed below.'
              : you.cutOff
                ? 'You were cut off last night, so you can’t vote today — but you can still talk, and you can still be voted for.'
                : 'Talk it through out loud. The host can call the vote at any time, or the day ends when the timer runs out.'}
          </p>
        </div>
        <div className="player-card">
          <div className="section-label">Players</div>
          <Roster players={view.players} youId={you.id} showRoles={showRoles} />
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
              <h2 style={{ marginTop: 8 }}>Who do you want to eject?</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                The most-voted player is ejected and their role is revealed. A tie ejects nobody.
                You can change your vote until every ballot is in.
              </p>
            </>
          ) : view.spectator ? (
            <>
              <h2 style={{ marginTop: 8 }}>The vote is on</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                You’re spectating. The table is voting on who to eject.
              </p>
            </>
          ) : (
            <>
              <h2 style={{ marginTop: 8 }}>You can’t vote this round</h2>
              <p className="small muted" style={{ marginTop: 6, fontSize: 14, lineHeight: 1.45 }}>
                You were cut off last night. You can still be voted for — and you can still see the
                ballot count below.
              </p>
            </>
          )}
          <div style={{ marginTop: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
              <span className="small muted strong">Ballots in</span>
              <span className="small strong">
                {vote.votedIds.length} / {vote.totalVoters}
              </span>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        </div>

        {vote.eligible && vote.yourVote ? (
          <div className="banner banner-info">
            Your vote: <strong>{nameOf(vote.yourVote)}</strong>
            <small>Tap someone else to change it — the vote resolves once everyone has voted.</small>
          </div>
        ) : null}

        {vote.eligible ? (
          <div className="player-card">
            <div className="section-label">Your vote</div>
            <Roster
              players={targets}
              youId={you.id}
              showRoles={false}
              selectedId={vote.yourVote}
              onPick={(id) => action('VOTE', { targetId: id })}
              emptyText="Nobody is left to vote for."
            />
          </div>
        ) : (
          <div className="player-card">
            <div className="section-label">Players</div>
            <Roster
              players={view.players}
              youId={you.id}
              showRoles={showRoles}
              votedIds={vote.votedIds}
            />
          </div>
        )}
      </>
    );
  }

  return (
    <div className="stack">
      <div className={`role-card ${roleClass}`}>
        <div className="role-kicker">
          {view.spectator ? 'Spectating — roles revealed' : 'Your secret role'}
          {' · '}
          {you.name}
        </div>
        <div className="role-name">
          {view.spectator ? 'Ejected' : roleTitle(you.role)}
          {!view.spectator && isCompromised ? ' 🕯️' : null}
          {!view.spectator && you.role === 'medic' ? ' ✚' : null}
        </div>
        <p>
          {view.spectator
            ? 'You’ve been ejected from the signal. You can see everyone’s role in the player lists, but you can’t act or vote.'
            : roleBlurb(you.role)}
        </p>
      </div>
      {nightBody}
      {dayBody}
      {voteBody}
    </div>
  );
}
