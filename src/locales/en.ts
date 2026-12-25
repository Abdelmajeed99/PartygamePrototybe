/**
 * English message catalog. Every user-facing string in the platform lives here
 * (and in the other locale files with exactly the same keys).
 *
 * Keys are flat and dot-separated so `MessageKey` stays a simple string union.
 * `{name}` placeholders are interpolated by `t()` in src/i18n; numeric params
 * are automatically passed through the locale's number formatter.
 */
export const en = {
  /* ---------- App / shared ---------- */
  'app.title': 'Party Platform',
  'app.tagline': 'Two games, one host screen, everyone’s phone as a controller.',
  'app.footerNote': 'Rooms live in memory only and end when the host page disconnects.',

  'common.unknown': 'Unknown',
  'common.you': 'You',
  'common.youSuffix': ' (you)',
  'common.spectating': 'Spectating',
  'common.listSeparator': ', ',
  'common.partSeparator': ' · ',

  'language.label': 'Language',
  'language.settingsAria': 'Language settings',

  'countdown.remaining': 'Time remaining',

  /* ---------- Game registry (names + descriptions) ---------- */
  'game.signal-lost.name': 'Signal Lost',
  'game.signal-lost.description':
    'Hidden roles and three timed phases. Compromised agents cut off a crew member each night, a secret Medic can block it, and everyone argues their way through the day before voting to eject a suspect.',
  'game.bluff.name': 'Bluff',
  'game.bluff.description':
    'One player knows the real answer. Everyone else invents a convincing lie, all answers get shuffled together, and the table votes for the one they think is true. First to 5000 points wins.',

  /* ---------- Roles, teams, outcomes ---------- */
  'role.crew': 'Crew',
  'role.medic': 'Medic',
  'role.compromised': 'Compromised',
  'role.crew.blurb':
    'You’re Crew. You have no night action — talk, listen, and vote out the Compromised before they outnumber you.',
  'role.medic.blurb':
    'You’re secretly on the Crew. Each night you may protect one player from being cut off — even yourself. If you’re ejected, nobody can block the cut.',
  'role.compromised.blurb':
    'You’re a saboteur hiding among the Crew. Each night, agree with your fellow saboteurs on one Crew-side player to cut off. By day, blend in.',
  'team.crewWins': '🛰️ Crew wins!',
  'team.compromisedWins': '📡 Compromised win!',
  'signal.detail.crewWins': 'Every Compromised agent has been ejected. Crew wins!',
  'signal.detail.compromisedWins':
    'The Compromised now equal or outnumber the crew. Compromised win!',
  'bluff.winDetail': '{name} wins with {score} points!',

  /* ---------- Server errors / room closed ---------- */
  'error.badRequest': 'Malformed request.',
  'error.malformedMessage': 'Malformed message.',
  'error.malformedAction': 'Malformed action.',
  'error.alreadyPlayer': 'This connection already joined as a player.',
  'error.hostCannotJoin': 'Host connections cannot join as players.',
  'error.unknownRequest': 'Unknown request type.',
  'error.notInRoomPlayer': 'Join a room before sending moves.',
  'error.notInRoomHost': 'Host a room first.',
  'error.alreadyStarted': 'The game has already started.',
  'error.pickGame': 'Pick a game from the list.',
  'error.unknownGame': 'That game is not registered.',
  'error.noGameSelected': 'Pick a game before starting.',
  'error.invalidPlayerCount': '{game} needs {min}–{max} players (you have {count}).',
  'error.roomNotFoundCode': 'No room with code {code}. Check the code on the host screen.',
  'error.roomCodeRequired': 'Enter the room code.',
  'error.joinAfterStart': 'That game is already in progress, so you can’t join as a new player.',
  'error.nameRequired': 'Enter a name to join.',
  'error.nameTooLong': 'Names can be at most {max} characters.',
  'error.roomFullGame': 'This room is full: {game} allows at most {capacity} players.',
  'error.roomFull': 'This room is full.',
  'error.sessionReplaced': 'This seat reconnected from another tab.',
  'error.noGameRunning': 'No game is running yet.',
  'error.gameAlreadyOver': 'The game is already over.',
  'error.moveNotApplied': 'That move could not be applied.',
  'error.moveNotAllowed': 'That move isn’t allowed right now.',
  'closed.hostDisconnected': 'The host disconnected, so the room closed.',
  'closed.hostStartedNewRoom': 'The host started a new room.',
  'closed.roomUnavailable': 'The room is no longer available.',
  'closed.connectionLost': 'Lost the connection to the game server, so the room closed.',

  /* ---------- Host app shell ---------- */
  'host.openingTitle': 'Opening a party room…',
  'host.openingSub': 'Talking to the local game server.',
  'host.roomClosedTitle': 'Room closed',
  'host.createNewRoom': 'Create a new room',
  'host.roomSub': 'Room {code} · {lanUrl} · {connected}/{total} phones online',
  'host.startNewRoom': 'Start a new room',
  'host.notConnectedToast': 'Not connected to the server. Start a new room.',

  /* ---------- Host lobby ---------- */
  'host.roomPill': 'Room {code}',
  'host.localWifiOnly': 'Local Wi-Fi only',
  'host.scanToJoin': 'Scan to join',
  'host.joinOnPhones': 'Players join on their phones',
  'host.qrAlt': 'QR code to join room {code}',
  'host.qrFailed': 'Could not draw the QR code. Use the URL and room code.',
  'host.qrDrawing': 'Drawing QR code…',
  'host.roomCodeLabel': 'Room code',
  'host.hostAddressLabel': 'Host address (LAN)',
  'host.openLinkLabel': 'Or open this link on the phone',
  'host.noInstall':
    'No install, no accounts, no internet needed. Phones must be on the same Wi-Fi as this computer.',
  'host.lobby': 'Lobby',
  'host.playersCount': 'Players ({count})',
  'host.onlineUpTo': '{connected} online · up to {max}',
  'host.waitingFirst': 'Waiting for the first player…',
  'host.scanHint': 'Scan the QR code or enter code {code} at {host}/play',
  'host.offline': 'offline',
  'host.online': 'online',
  'host.offlineReconnect': 'offline — can reconnect',
  'host.offlineKept':
    'Offline seats are kept — players reconnect automatically when their phone comes back.',
  'host.pickGame': 'Pick a game',
  'host.whatPlaying': 'What are we playing?',
  'host.playerRange': '{min}–{max} players',
  'host.enoughPlayers': 'Enough players ({count})',
  'host.needsMore_one': 'Needs 1 more',
  'host.needsMore_other': 'Needs {count} more',
  'host.tooManyPlayers': 'Too many players',
  'host.startGame': 'Start game',
  'host.startHintPick': 'Pick a game above to enable Start.',
  'host.startHintNeeds':
    '{game} needs at least {min} players — {missing} more to go.',
  'host.startHintTooMany': '{game} allows at most {max} players (you have {count}).',
  'host.startHintReady': 'Ready: {game} starts with {count} players.',
  'host.lobbyFoot':
    'Adding a game to the platform is one folder plus one line in the registry — the lobby picks it up automatically.',

  /* ---------- Player app shell ---------- */
  'player.joinTitle': 'Join the party',
  'player.joinSubtitle': 'Enter the room code shown on the host screen.',
  'player.roomCodeLabel': 'Room code',
  'player.nameLabel': 'Your name',
  'player.namePlaceholder': 'e.g. Sam',
  'player.codePlaceholder': 'ABCD',
  'player.joinButton': 'Join room',
  'player.joinFootnote':
    'No install, no account. Your phone just needs to be on the same Wi-Fi as the host. Already had a seat? Entering the same code brings it right back.',
  'player.errorCodeLength': 'Enter the 4-character room code shown on the host screen.',
  'player.errorNameRequired': 'Enter a name so the table knows who you are.',
  'player.errorNameTooLong': 'Names can be at most 16 characters.',
  'player.joiningRoom': 'Joining room {code}…',
  'player.connecting': 'Connecting…',
  'player.connectingSub': 'Talking to the game server.',
  'player.connectingError':
    'Can’t reach the game server yet — still trying. Check that you’re on the same Wi-Fi as the host.',
  'player.cancel': 'Cancel',
  'player.reconnectTryAgain': 'Reconnecting… try that again in a moment.',
  'player.reconnecting': 'Reconnecting…',
  'player.reconnectBar': 'Connection lost — reconnecting you to your seat…',
  'player.gettingReady': 'Getting the game ready…',
  'player.roomPill': 'Room {code}',
  'player.seatTakenTitle': 'This seat opened somewhere else',
  'player.sessionReplacedSuffix':
    'If that wasn’t you, or you want this tab to be your controller, take the seat back below.',
  'player.takeSeatBack': 'Take my seat back',
  'player.enterDifferentRoom': 'Enter a different room',
  'player.joinAnotherRoom': 'Join another room',
  'player.closedFooter':
    'Rooms are in memory only — when the host closes the page, the room ends.',
  'player.hostStartedNewTitle': 'The host started a new room',
  'player.roomClosedTitle': 'Room closed',
  'player.roomUnavailable': 'The room is no longer available.',

  /* ---------- Player lobby wait ---------- */
  'lobby.youreIn': 'You’re in',
  'lobby.youreInNamed': 'You’re in, {name}',
  'lobby.waitingHost': 'Waiting for the host…',
  'lobby.keepOpen':
    'Keep this page open. When the host starts the game, this phone becomes your secret controller.',
  'lobby.inLobby': 'In the lobby ({count})',
  'lobby.range': '{min}–{max} players',
  'lobby.ready': 'ready',
  'lobby.offline': 'offline',
  'lobby.upNext': 'Up next',
  'lobby.needsMore_one': 'Needs 1 more player',
  'lobby.needsMore_other': 'Needs {count} more players',
  'lobby.tooMany': 'Too many players for this game',
  'lobby.enough': 'Enough players',
  'lobby.noGameYet': 'The host hasn’t picked a game yet. Chat while you wait!',

  /* ---------- Bluff host board ---------- */
  'bluffHost.roundEyebrowAnswering': 'Round {round} · Make up a lie',
  'bluffHost.questionIs': 'The question is…',
  'bluffHost.readerPill': 'Reader: {name}',
  'bluffHost.quoted': '“{question}”',
  'bluffHost.answeringLeadBefore': 'Everyone except',
  'bluffHost.answeringLeadAfter': 'is typing a fake answer on their phone.',
  'bluffHost.liesSubmitted': 'Lies submitted',
  'bluffHost.statusLied': '✓ lied',
  'bluffHost.statusThinking': 'thinking…',
  'bluffHost.statusVoted': '✓ voted',
  'bluffHost.answeringNote':
    'The Reader reads the question out loud. Don’t give away the real answer! When every lie is in, the real answer joins the pile and voting begins on everyone’s phones.',
  'bluffHost.roundEyebrowVoting': 'Round {round} · Vote',
  'bluffHost.whichTruth': 'Which one is the truth?',
  'bluffHost.ballotsIn': 'Ballots in',
  'bluffHost.votingNote':
    'Read the options aloud. Everyone except the Reader votes on their phone — and nobody may vote for their own lie. Voters can change their pick until the last ballot is in.',
  'bluffHost.gameOver': 'Game over',
  'bluffHost.roundReveal': 'Round {round} · Reveal',
  'bluffHost.winnerTitle': '🏆 {name} wins!',
  'bluffHost.truthComesOut': 'The truth comes out',
  'bluffHost.firstTo': 'First to {target}',
  'bluffHost.playAgainNote': 'Start a new room from the top of the screen to play again.',
  'bluffHost.truthTag': '✓ The truth',
  'bluffHost.lieBy': 'Lie by {name}',
  'bluffHost.votedBy': 'Voted by {names}',
  'bluffHost.nobodyVoted': 'Nobody voted for this',
  'bluffHost.readerBonusPill': 'Nobody found the truth — Reader {name} gets +{points}',
  'bluffHost.foundTruthPill': 'Found the truth (+{points} each): {names}',
  'bluffHost.fakeVotesPill': '{name}: +{points}',
  'bluffHost.nextRound': 'Next round: {name} reads',
  'bluffHost.nextPlayer': 'next player',
  'bluffHost.scoreboard': 'Scoreboard',
  'bluffHost.firstToWins': 'First to {target} wins',
  'bluffHost.readerTag': 'Reader',
  'bluffHost.scoring': 'Scoring',
  'bluffHost.scoreFakeRule': 'for every player who votes for your fake answer.',
  'bluffHost.scoreTruthRule': 'for finding the real answer.',
  'bluffHost.scoreReaderRule': 'to the Reader when nobody finds the truth.',
  'bluffHost.scoringNote':
    'You can’t vote for your own lie. The Reader rotates every round and doesn’t vote. The game ends the moment someone reaches 5000 after a round.',

  /* ---------- Bluff player screen ---------- */
  'bluffPlayer.roundPill': 'Round {round}',
  'bluffPlayer.pointsPill': '{score} pts',
  'bluffPlayer.readerKicker': 'You’re the Reader this round',
  'bluffPlayer.readAloud': 'Read it aloud',
  'bluffPlayer.readerBlurb':
    'Read the question to the table, but don’t reveal the real answer. Everyone else is typing a lie — and you get +{points} if nobody finds the truth.',
  'bluffPlayer.questionLabel': 'Question',
  'bluffPlayer.theQuestion': 'The question',
  'bluffPlayer.realAnswerSecret': 'The real answer — keep it secret!',
  'bluffPlayer.onceLiesIn':
    'Once every lie is in, all answers get shuffled with the truth and everyone votes.',
  'bluffPlayer.yourFakeAnswer': 'Your fake answer',
  'bluffPlayer.fakePlaceholder': 'Type a believable lie…',
  'bluffPlayer.fakeHint': 'Make it convincing — you can’t use the real answer.',
  'bluffPlayer.sending': 'Sending…',
  'bluffPlayer.submitLie': 'Submit my lie',
  'bluffPlayer.lieIn': 'Your lie is in ✓',
  'bluffPlayer.waitingOtherLies': 'Waiting for the other lies',
  'bluffPlayer.waitingOtherLiesNote':
    'When everyone is in, the real answer joins the pile and you’ll vote for the one you think is true.',
  'bluffPlayer.realAnswer': 'The real answer',
  'bluffPlayer.readerSitTight': 'You’re the Reader — sit tight, no voting for you.',
  'bluffPlayer.readerSitTightSmall':
    'You get +{points} if nobody at the table finds the truth.',
  'bluffPlayer.readAlong': 'Read along — don’t give it away!',
  'bluffPlayer.whichReal': 'Which one is the real answer?',
  'bluffPlayer.voteBlurb':
    'Tap the answer you think is true. You can’t vote for your own lie, and you can change your vote until every ballot is in.',
  'bluffPlayer.yourLie': 'Your lie',
  'bluffPlayer.voted': '✓ Voted',
  'bluffPlayer.voteLocked':
    'Vote locked in. Tap a different answer to change it until everyone has voted.',
  'bluffPlayer.errorTypeFirst': 'Type a fake answer first.',
  'bluffPlayer.errorTooLong': 'Keep it under {max} characters.',
  'bluffPlayer.fellForLie_one': '1 player fell for your lie (+{points})',
  'bluffPlayer.fellForLie_other': '{count} players fell for your lie (+{points})',
  'bluffPlayer.foundTruthPart': 'You found the truth (+{points})',
  'bluffPlayer.readerBonusPart': 'Nobody found the truth (+{points})',
  'bluffPlayer.noReaderBonus': 'Someone found the truth, so no Reader bonus this round.',
  'bluffPlayer.noPoints': 'No points for you this round — get ’em next time.',
  'bluffPlayer.yourRound': 'Your round',
  'bluffPlayer.scoreNow': 'Your score is now {score}.',
  'bluffPlayer.whatEveryone': 'What everyone answered',
  'bluffPlayer.realAnswerTag': '✓ The real answer',
  'bluffPlayer.votedByLower': 'voted by {names}',
  'bluffPlayer.nobodyVotedIt': 'nobody voted for it',
  'bluffPlayer.pointsThisRound': 'Points this round',
  'bluffPlayer.noPointsRound': 'No points were scored this round.',
  'bluffPlayer.readerEarned': 'Nobody found the truth — Reader {name} earned +{points}.',
  'bluffPlayer.truthFoundBy': 'Truth found by {names} (+{points} each).',
  'bluffPlayer.finalScores': 'Final scores',
  'bluffPlayer.scoresSoFar': 'Scores so far',
  'bluffPlayer.readerSuffix': ' · Reader',
  'bluffPlayer.overNote': 'Game over — the host will start a new room to play again.',
  'bluffPlayer.congrats': 'That’s you — congratulations! 🎉',
  'bluffPlayer.resultsIn': 'Round {round} results are in',
  'bluffPlayer.resultsInSmall':
    'Next round starts on the host screen — stay on this page.',
  'bluffPlayer.winnerBanner': '🏆 {name} wins!',
  /* ---------- Signal Lost host board ---------- */
  'signalHost.roundDay': 'Round {round} · Day',
  'signalHost.morningReport': 'Morning report',
  'signalHost.scatteredBanner':
    'The Compromised couldn’t agree on a target — nobody was cut off last night.',
  'signalHost.scatteredSmall': 'The night was scattered. Everyone is still in the game.',
  'signalHost.blockedBanner': 'Someone tried to cut off {name} — but the Medic blocked it!',
  'signalHost.blockedSmall': 'Nobody was cut off. Everyone can vote today.',
  'signalHost.cutOffBanner': '{name} was cut off last night.',
  'signalHost.cutOffSmall': 'They are still in the game, but they can’t vote today.',
  'signalHost.quietBanner': 'A quiet night — nobody was cut off.',
  'signalHost.quietSmall': 'Everyone can vote today.',
  'signalHost.dayNote':
    'Talk it through out loud. When the table is ready, skip straight to the vote — or let the timer run out and voting starts automatically.',
  'signalHost.callVote': 'Call the vote now',
  'signalHost.roundVote': 'Round {round} · Vote',
  'signalHost.whoEjected': 'Who gets ejected?',
  'signalHost.voteLead':
    'Everyone who is alive and wasn’t cut off votes on their phone. The most-voted player is ejected and their role is revealed. A tie ejects nobody.',
  'signalHost.ballotsIn': 'Ballots in',
  'signalHost.voteNote':
    'Voters can change their mind until every ballot is in. When the last vote lands, the result appears here.',
  'signalHost.gameOver': 'Game over',
  'signalHost.finalVote': 'Final vote:',
  'signalHost.finalVoteEjectedBefore': '{name} was ejected — they were',
  'signalHost.finalVoteSuffix': '.',
  'signalHost.tieAtTop': ' (There was also a tie at the top.)',
  'signalHost.tiedNoEject': 'the vote was tied, so nobody was ejected.',
  'signalHost.noVotesCast': 'no votes were cast.',
  'signalHost.overNote':
    'Every role is now shown in the player list. Start a new room from the top of the screen to play again.',
  'signalHost.signalStatus': 'Signal status',
  'signalHost.stillConnected': '{alive} of {total} still connected to the signal',
  'signalHost.votedTag': 'Voted',
  'signalHost.cutOffTag': 'Cut off',
  'signalHost.ejectedTag': 'Ejected',
  'signalHost.howItWorks': 'How Signal Lost works',
  'signalHost.howNightStrong': 'Night (60s):',
  'signalHost.howNight':
    'the Compromised secretly pick a Crew-side player to cut off. A secret Medic protects one player. If they match, the cut is blocked. Two Compromised must agree or the cut scatters.',
  'signalHost.howDayStrong': 'Day (3 min):',
  'signalHost.howDay': 'the table discusses. The host can skip to the vote early.',
  'signalHost.howVoteStrong': 'Vote (30s):',
  'signalHost.howVote':
    'everyone alive except the player cut off last night votes. Plurality ejects and reveals a role; a tie ejects nobody.',
  'signalHost.howWinStrong': 'Win:',
  'signalHost.winRuleOne':
    'One Compromised is hiding among {count} players. Crew wins when every Compromised is ejected; Compromised win when they equal or outnumber everyone else.',
  'signalHost.winRuleTwo':
    'Two Compromised are hiding among {count} players. Crew wins when every Compromised is ejected; Compromised win when they equal or outnumber everyone else.',
  'signalHost.lastVote': 'Last vote',
  'signalHost.lastVoteEjectedBefore': '{name} was ejected —',
  'signalHost.lastVoteTie': 'Tie — nobody was ejected.',
  'signalHost.lastVoteNoVotes': 'No votes were cast — nobody was ejected.',
  'signalHost.voteCountOne': '{count} vote',
  'signalHost.voteCountOther': '{count} votes',
  'signalHost.roundNight': 'Round {round} · Night',
  'signalHost.nightFalls': 'Night falls',
  'signalHost.nightLead':
    'The Compromised are choosing someone to cut off. The Medic may protect one player. Everyone else — keep your eyes on your own phone.',
  'signalHost.eyesDown': '🌙 Eyes down. Phones only.',
  'signalHost.eyesDownSmall':
    'Night ends automatically when the timer hits zero — or early as soon as the Compromised agree on a target and the Medic has made a choice.',
  'signalHost.nightNote':
    'Whispers are allowed, but nobody may show their phone. In the morning this screen will show whether a cut was made, blocked, or scattered.',

  /* ---------- Signal Lost player screen ---------- */
  'signalPlayer.phaseNight': 'Night · Round {round}',
  'signalPlayer.phaseDay': 'Day · Round {round}',
  'signalPlayer.phaseVote': 'Vote · Round {round}',
  'signalPlayer.phaseOver': 'Game over',
  'signalPlayer.yourResult': 'Your result',
  'signalPlayer.wonAs': 'You were {role} — you’re on the winning side! 🎉',
  'signalPlayer.lostAs': 'You were {role} — the other side won this time.',
  'signalPlayer.finalVote': 'Final vote:',
  'signalPlayer.allRolesNote':
    'Every role is revealed below. The host will start a new room to play again.',
  'signalPlayer.allRoles': 'All roles',
  'signalPlayer.spectatingRound': 'You’re spectating this round.',
  'signalPlayer.spectatingNightBlurb':
    'The Compromised are choosing a target and the Medic may protect someone. You can see everyone’s role below.',
  'signalPlayer.lastVoteUpper': 'LAST VOTE',
  'signalPlayer.players': 'Players',
  'signalPlayer.whoCutOff': 'Who do you cut off?',
  'signalPlayer.compromisedBlurb':
    'Pick a Crew-side player. With two saboteurs, you both have to pick the same target — if you disagree, the cut scatters and nobody is cut off.',
  'signalPlayer.fellowSaboteur_one': 'Your fellow saboteur',
  'signalPlayer.fellowSaboteur_other': 'Your fellow saboteurs',
  'signalPlayer.teammateEjected': 'ejected',
  'signalPlayer.teammatePicks': 'picks {name}',
  'signalPlayer.thinking': 'thinking…',
  'signalPlayer.yourPick': 'Your pick:',
  'signalPlayer.yourPickSmall':
    'Tap someone else to change it. If everyone agrees, the night ends early.',
  'signalPlayer.pickTarget': 'Tap a player to choose tonight’s target.',
  'signalPlayer.pickTargetSmall': 'You can change your pick until the night resolves.',
  'signalPlayer.chooseTarget': 'Choose a target',
  'signalPlayer.noTargets': 'No Crew-side targets are left alive.',
  'signalPlayer.whoProtect': 'Who do you protect tonight?',
  'signalPlayer.medicBlurb':
    'If the Compromised target the player you choose, the cut is blocked. You may protect yourself. You can change your choice until the night resolves.',
  'signalPlayer.protecting': 'You’re protecting {name}.',
  'signalPlayer.protectingSmall': 'Tap someone else to change it.',
  'signalPlayer.protectTap': 'Tap a player to protect them.',
  'signalPlayer.protectTapSmall':
    'If the saboteurs pick the same person, nobody is cut off.',
  'signalPlayer.protectSomeone': 'Protect someone',
  'signalPlayer.nightFalls': 'Night falls 🌙',
  'signalPlayer.crewNightBlurb':
    'The Compromised are choosing someone to cut off. The Medic might block it. Keep your eyes on your own phone — you’ll see what happened in the morning.',
  'signalPlayer.whatNow': 'What now?',
  'signalPlayer.spectatingDay':
    'You’re spectating. Watch the debate — everyone’s role is listed below.',
  'signalPlayer.cutOffDay':
    'You were cut off last night, so you can’t vote today — but you can still talk, and you can still be voted for.',
  'signalPlayer.dayBlurb':
    'Talk it through out loud. The host can call the vote at any time, or the day ends when the timer runs out.',
  'signalPlayer.whoEject': 'Who do you want to eject?',
  'signalPlayer.voteBlurb':
    'The most-voted player is ejected and their role is revealed. A tie ejects nobody. You can change your vote until every ballot is in.',
  'signalPlayer.voteIsOn': 'The vote is on',
  'signalPlayer.spectatingVote': 'You’re spectating. The table is voting on who to eject.',
  'signalPlayer.cantVote': 'You can’t vote this round',
  'signalPlayer.cutOffVote':
    'You were cut off last night. You can still be voted for — and you can still see the ballot count below.',
  'signalPlayer.ballotsIn': 'Ballots in',
  'signalPlayer.yourVote': 'Your vote:',
  'signalPlayer.yourVoteSmall':
    'Tap someone else to change it — the vote resolves once everyone has voted.',
  'signalPlayer.yourVoteLabel': 'Your vote',
  'signalPlayer.noOneToVote': 'Nobody is left to vote for.',
  'signalPlayer.nobodyAvailable': 'Nobody available.',
  'signalPlayer.spectatingRoles': 'Spectating — roles revealed',
  'signalPlayer.secretRole': 'Your secret role',
  'signalPlayer.ejected': 'Ejected',
  'signalPlayer.spectatorBlurb':
    'You’ve been ejected from the signal. You can see everyone’s role in the player lists, but you can’t act or vote.',
  'signalPlayer.youTag': 'You',
  'signalPlayer.cutOffTag': 'Cut off',
  'signalPlayer.ejectedTag': 'Ejected',
  'signalPlayer.votedTag': 'Voted ✓',
  'signalPlayer.picked': '✓ Picked',
  'signalPlayer.yourVoteTag': '✓ Your vote',
  'signalPlayer.lastVoteEjectedBefore': '{name} was ejected — they were',
  'signalPlayer.lastVoteTie': 'The vote was tied — nobody was ejected.',
  'signalPlayer.lastVoteNoVotes': 'No votes were cast — nobody was ejected.',
  'signalPlayer.dayScattered':
    'The Compromised couldn’t agree — nobody was cut off last night.',
  'signalPlayer.dayScatteredSmall': 'The night was scattered. Everyone is still in the game.',
  'signalPlayer.dayBlocked': 'Someone tried to cut off {name} — but the Medic blocked it!',
  'signalPlayer.dayBlockedSmall': 'Nobody was cut off. Everyone can vote today.',
  'signalPlayer.dayCutOff': '{name} was cut off last night.',
  'signalPlayer.dayCutOffYou':
    'That’s you — you can’t vote today, but you’re still in the game and can still be voted for.',
  'signalPlayer.dayCutOffOther': 'They can’t vote today, but they’re still in the game.',
  'signalPlayer.dayQuiet': 'A quiet night — nobody was cut off.',
  'signalPlayer.dayQuietSmall': 'Everyone can vote today.',
  'signalPlayer.roleSuffixReader': ' · Reader',
} as const;

export type MessageKey = keyof typeof en;
