import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_CODES,
  LOCALE_LIST,
  directionForLocale,
  formatNumber,
  formatOptionLetter,
  normalizeLocale,
  t,
} from './index';
import { ar } from '../locales/ar';
import { arBluffQuestions } from '../locales/ar-content';
import { en, type MessageKey } from '../locales/en';
import { BLUFF_QUESTIONS } from '../games/bluff/questions';
import {
  bluffHostView,
  bluffIsOver,
  bluffPlayerView,
  createBluff,
  reduceBluff,
} from '../games/bluff/engine';
import {
  createSignalLost,
  reduceSignalLost,
  roleLabel,
  signalHostView,
  signalIsOver,
  signalPlayerView,
} from '../games/signal-lost/engine';
import { SYSTEM_ID } from '../games/types';
import { mulberry32 } from '../games/util';
import { gameSummaries } from '../games';

const ARABIC_SCRIPT = /[\u0600-\u06FF]/u;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort();
}

/**
 * Keys where the target language intentionally does not repeat a placeholder
 * from the English template (e.g. Arabic says "one vote" without a numeral).
 */
const PLACEHOLDER_OMISSIONS: ReadonlySet<MessageKey> = new Set<MessageKey>([
  'signalHost.voteCountOne',
]);

describe('locale registry', () => {
  it('lists every locale with id, native name and direction; Arabic is RTL and English LTR', () => {
    expect(LOCALE_CODES).toEqual(['en', 'ar']);
    expect(DEFAULT_LOCALE).toBe('en');
    expect(LOCALE_LIST.map((definition) => definition.id)).toEqual(LOCALE_CODES);
    for (const code of LOCALE_CODES) {
      const definition = LOCALES[code];
      expect(definition.id).toBe(code);
      expect(definition.name.length).toBeGreaterThan(0);
      expect(definition.nativeName.length).toBeGreaterThan(0);
      expect(['ltr', 'rtl']).toContain(definition.dir);
      expect(definition.messages).toBe(code === 'ar' ? ar : en);
    }
    expect(LOCALES.ar.nativeName).toBe('العربية');
    expect(directionForLocale('ar')).toBe('rtl');
    expect(directionForLocale('en')).toBe('ltr');
    expect(LOCALES.en.digits).toBe('western');
    expect(LOCALES.ar.digits).toBe('western');
    expect(LOCALES.ar.optionLetters!.length).toBeGreaterThanOrEqual(10);
  });

  it('normalizes BCP-47 tags and falls back to English for unknown locales', () => {
    expect(normalizeLocale('ar')).toBe('ar');
    expect(normalizeLocale('ar-EG')).toBe('ar');
    expect(normalizeLocale('AR_sa')).toBe('ar');
    expect(normalizeLocale(' ar-eg ')).toBe('ar');
    expect(normalizeLocale('en')).toBe('en');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('fr')).toBe('en');
    expect(normalizeLocale('')).toBe('en');
    expect(normalizeLocale(undefined)).toBe('en');
    expect(normalizeLocale(null)).toBe('en');
    expect(normalizeLocale(42)).toBe('en');
  });
});

describe('message catalogs', () => {
  const englishKeys = (Object.keys(en) as MessageKey[]).sort();

  it('ships every English key in every locale, with no extras and no empty values', () => {
    expect(englishKeys.length).toBeGreaterThan(300);
    for (const code of LOCALE_CODES) {
      const catalog = LOCALES[code].messages as Readonly<Record<MessageKey, string>>;
      expect(Object.keys(catalog).sort()).toEqual(englishKeys);
      for (const key of englishKeys) {
        const value = catalog[key];
        expect(typeof value, `${code}:${key}`).toBe('string');
        expect(value.trim().length, `${code}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps placeholders consistent so no locale can silently drop or invent a value', () => {
    const arCatalog = ar as Readonly<Record<MessageKey, string>>;
    for (const key of englishKeys) {
      const enParams = placeholders(en[key]);
      const arParams = placeholders(arCatalog[key]);
      // A translation may never reference a param the English template lacks.
      for (const param of arParams) {
        expect(enParams, `${key} uses {${param}} which is not in en.ts`).toContain(param);
      }
      if (!PLACEHOLDER_OMISSIONS.has(key)) {
        expect(arParams, `${key} placeholder set`).toEqual(enParams);
      }
    }
  });

  it('translates the Arabic catalog instead of copying English', () => {
    const arCatalog = ar as Readonly<Record<MessageKey, string>>;
    const withArabic = englishKeys.filter((key) => ARABIC_SCRIPT.test(arCatalog[key]));
    expect(withArabic.length).toBeGreaterThanOrEqual(englishKeys.length - 6);
    // Only separators, the Latin room-code placeholder, a shared pattern and punctuation may coincide.
    const identical = englishKeys.filter((key) => arCatalog[key] === en[key]);
    expect(identical.sort()).toEqual(
      [
        'bluffHost.fakeVotesPill',
        'common.partSeparator',
        'player.codePlaceholder',
        'signalHost.finalVoteSuffix',
      ].sort(),
    );
    expect(ar['app.title']).toBe('منصة الحفلات');
    expect(ar['language.settingsAria']).not.toBe(en['language.settingsAria']);
  });
});

describe('t() and number formatting', () => {
  it('interpolates named params and formats numeric params through the locale formatter', () => {
    expect(t('en', 'host.startHintReady', { game: 'Bluff', count: 3 })).toBe(
      'Ready: Bluff starts with 3 players.',
    );
    expect(t('ar', 'host.startHintReady', { game: 'بلوف', count: 3 })).toBe(
      'جاهز: تبدأ بلوف بـ3 لاعبين.',
    );
    expect(t('ar', 'bluff.winDetail', { name: 'سارة', score: 5000 })).toBe(
      'فاز سارة بـ5000 نقطة!',
    );
    // String params are not number-formatted; unknown placeholders stay untouched.
    expect(t('en', 'bluff.winDetail', { name: 'Ava' })).toBe('Ava wins with {score} points!');
  });

  it('uses Western digits by default in Arabic, and switches every number when `digits` changes', () => {
    expect(formatNumber('en', 1234)).toBe('1234');
    expect(formatNumber('ar', 1234)).toBe('1234');
    expect(formatNumber('ar', '007')).toBe('007');
    const connected = t('ar', 'signalHost.stillConnected', { alive: 4, total: 7 });
    expect(connected).toContain('4');
    expect(connected).toContain('7');
    expect(connected).not.toMatch(/[٠-٩]/);

    const switchable = LOCALES.ar as unknown as { digits: 'western' | 'arabic' };
    const previous = switchable.digits;
    try {
      switchable.digits = 'arabic';
      expect(formatNumber('ar', 1234)).toBe('١٢٣٤');
      expect(formatNumber('ar', '007')).toBe('٠٠٧');
      expect(t('ar', 'bluff.winDetail', { name: 'سارة', score: 5000 })).toBe(
        'فاز سارة بـ٥٠٠٠ نقطة!',
      );
      expect(t('ar', 'host.playersCount', { count: 12 })).toBe('اللاعبون (١٢)');
      // Other locales keep their own digit setting.
      expect(formatNumber('en', 1234)).toBe('1234');
    } finally {
      switchable.digits = previous;
    }
    expect(formatNumber('ar', 1234)).toBe('1234');
  });

  it('maps option letters per locale and falls back to Latin letters beyond the list', () => {
    expect(formatOptionLetter('en', 0)).toBe('A');
    expect(formatOptionLetter('en', 2)).toBe('C');
    expect(formatOptionLetter('en', 25)).toBe('Z');
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => formatOptionLetter('ar', i))).toEqual([
      'أ',
      'ب',
      'ج',
      'د',
      'هـ',
      'و',
      'ز',
      'ح',
      'ط',
      'ي',
    ]);
    expect(formatOptionLetter('ar', 10)).toBe('K');
    expect(formatOptionLetter('ar', 11)).toBe('L');
  });
});

describe('game registry localization', () => {
  it('localizes game names and descriptions in the lobby summaries', () => {
    expect(gameSummaries().map((g) => g.name)).toEqual(['Signal Lost', 'Bluff']);
    expect(gameSummaries('en')).toEqual(gameSummaries());
    expect(gameSummaries('ar').map((g) => g.name)).toEqual([
      t('ar', 'game.signal-lost.name'),
      t('ar', 'game.bluff.name'),
    ]);
    for (const summary of gameSummaries('ar')) {
      expect(summary.name).toMatch(ARABIC_SCRIPT);
      expect(summary.description).toMatch(ARABIC_SCRIPT);
      expect(summary.description).toBe(t('ar', `game.${summary.id}.description` as MessageKey));
    }
    // Structural fields are locale-independent.
    expect(gameSummaries('ar').map((g) => [g.id, g.minPlayers, g.maxPlayers])).toEqual(
      gameSummaries('en').map((g) => [g.id, g.minPlayers, g.maxPlayers]),
    );
  });
});

describe('engine localization', () => {
  const players = [
    { id: 'p1', name: 'Ava' },
    { id: 'p2', name: 'Ben' },
    { id: 'p3', name: 'Cleo' },
  ];
  /**
   * Slot 1 has different content in English and Arabic
   * (English: a planet; Arabic: a city), which also lets us prove that the
   * truth is rejected as a fake in EVERY language.
   */
  const QUESTION_INDEX = 1;
  const EN_TRUTH = BLUFF_QUESTIONS[QUESTION_INDEX]!.answer;
  const AR_TRUTH = arBluffQuestions[QUESTION_INDEX]!.answer;

  function startedBluff(seed = 7) {
    const rng = mulberry32(seed);
    let state = createBluff(players, rng);
    state = reduceBluff(state, { playerId: SYSTEM_ID, type: 'BEGIN', payload: { now: 0 } }, rng);
    const rest = state.questionOrder.filter((index) => index !== QUESTION_INDEX);
    state = { ...state, questionOrder: [QUESTION_INDEX, ...rest], questionCursor: 0 };
    return { state, rng };
  }

  it('Bluff: serves the question bank in the viewer’s locale while defaulting to English', () => {
    expect(EN_TRUTH).not.toBe(AR_TRUTH);
    const { state } = startedBluff();
    const nonReaders = state.players.filter((p) => p.id !== state.readerId);
    const readerId = state.readerId;

    // Default locale === English, byte for byte.
    expect(bluffHostView(state)).toEqual(bluffHostView(state, 'en'));
    expect(bluffPlayerView(state, readerId)).toEqual(bluffPlayerView(state, readerId, 'en'));

    const hostEn = bluffHostView(state, 'en');
    const hostAr = bluffHostView(state, 'ar');
    expect(hostEn.question!.question).toBe(BLUFF_QUESTIONS[QUESTION_INDEX]!.question);
    expect(hostAr.question!.question).toBe(arBluffQuestions[QUESTION_INDEX]!.question);
    expect(hostAr.question!.question).toMatch(ARABIC_SCRIPT);

    const readerEn = bluffPlayerView(state, readerId, 'en');
    const readerAr = bluffPlayerView(state, readerId, 'ar');
    expect(readerEn.question).toEqual({
      question: BLUFF_QUESTIONS[QUESTION_INDEX]!.question,
      answer: EN_TRUTH,
    });
    expect(readerAr.question).toEqual({
      question: arBluffQuestions[QUESTION_INDEX]!.question,
      answer: AR_TRUTH,
    });

    for (const seat of nonReaders) {
      const viewAr = bluffPlayerView(state, seat.id, 'ar');
      expect(viewAr.question).toEqual({ question: arBluffQuestions[QUESTION_INDEX]!.question });
      expect(viewAr.question).not.toHaveProperty('answer');
      expect(bluffPlayerView(state, seat.id, 'en').question).toEqual({
        question: BLUFF_QUESTIONS[QUESTION_INDEX]!.question,
      });
      expect(bluffPlayerView(state, seat.id, 'en').question).not.toHaveProperty('answer');
      expect(viewAr.readerName).toBe(players.find((p) => p.id === readerId)!.name);
      expect(viewAr.you).toMatchObject({ id: seat.id, name: seat.name, isReader: false });
    }
  });

  it('Bluff: rejects the real answer in any language, then localizes options and reveal', () => {
    const { state, rng } = startedBluff();
    const nonReaders = state.players.filter((p) => p.id !== state.readerId);
    const first = nonReaders[0]!;
    const second = nonReaders[1]!;

    // The truth is rejected as a fake in the active locale AND in the other locale,
    // even with different casing/whitespace.
    for (const truth of [AR_TRUTH, EN_TRUTH, `  ${AR_TRUTH.toUpperCase()}  `, ` ${EN_TRUTH} `]) {
      const next = reduceBluff(
        state,
        { playerId: first.id, type: 'SUBMIT_FAKE', payload: { text: truth } },
        rng,
      );
      expect(next, `truth "${truth}" must be rejected`).toBe(state);
    }

    let voting = reduceBluff(
      state,
      { playerId: first.id, type: 'SUBMIT_FAKE', payload: { text: 'Lie one' } },
      rng,
    );
    // Duplicate fakes from another player are rejected too.
    expect(
      reduceBluff(voting, { playerId: second.id, type: 'SUBMIT_FAKE', payload: { text: 'lie one' } }, rng),
    ).toBe(voting);
    voting = reduceBluff(
      voting,
      { playerId: second.id, type: 'SUBMIT_FAKE', payload: { text: 'Lie two' } },
      rng,
    );
    expect(voting.phase).toBe('voting');

    const hostEn = bluffHostView(voting, 'en');
    const hostAr = bluffHostView(voting, 'ar');
    const enOptions = hostEn.options!.map((o) => o.text);
    const arOptions = hostAr.options!.map((o) => o.text);
    expect(enOptions).toContain(EN_TRUTH);
    expect(enOptions).not.toContain(AR_TRUTH);
    expect(arOptions).toContain(AR_TRUTH);
    expect(arOptions).not.toContain(EN_TRUTH);
    expect(enOptions).toHaveLength(3);
    expect(arOptions).toHaveLength(3);

    const playerAr = bluffPlayerView(voting, first.id, 'ar');
    expect(playerAr.options!.map((o) => o.text)).toContain(AR_TRUTH);
    expect(playerAr.options!.find((o) => o.isOwnFake)!.text).toBe('Lie one');
    const playerEn = bluffPlayerView(voting, first.id, 'en');
    expect(playerEn.options!.map((o) => o.text)).toContain(EN_TRUTH);
    const truthOptionId = hostEn.options!.find((o) => o.text === EN_TRUTH)!.id;
    // Option ids are locale-independent.
    expect(hostAr.options!.find((o) => o.text === AR_TRUTH)!.id).toBe(truthOptionId);

    // Both non-readers vote for the truth (the Reader does not vote).
    let scored = voting;
    for (const voter of nonReaders) {
      scored = reduceBluff(
        scored,
        { playerId: voter.id, type: 'VOTE', payload: { optionId: truthOptionId } },
        rng,
      );
    }
    expect(scored.phase).toBe('reveal');

    const revealEn = bluffHostView(scored, 'en').reveal!;
    const revealAr = bluffHostView(scored, 'ar').reveal!;
    expect(revealEn.question).toBe(BLUFF_QUESTIONS[QUESTION_INDEX]!.question);
    expect(revealEn.truth).toBe(EN_TRUTH);
    expect(revealEn.options.filter((o) => o.isTruth).map((o) => o.text)).toEqual([EN_TRUTH]);
    expect(revealAr.question).toBe(arBluffQuestions[QUESTION_INDEX]!.question);
    expect(revealAr.truth).toBe(AR_TRUTH);
    expect(revealAr.options.filter((o) => o.isTruth).map((o) => o.text)).toEqual([AR_TRUTH]);
    expect(revealAr.truthVoterNames).toEqual(revealEn.truthVoterNames);
    expect(revealAr.readerBonus).toBe(false);

    const readerRevealAr = bluffPlayerView(scored, state.readerId, 'ar');
    expect(readerRevealAr.reveal!.truth).toBe(AR_TRUTH);
    expect(readerRevealAr.reveal!.question).toBe(arBluffQuestions[QUESTION_INDEX]!.question);

    // Also check a round nobody solved, so the localized Reader-bonus rule applies.
    let missed = voting;
    for (const voter of nonReaders) {
      const options = bluffPlayerView(missed, voter.id, 'en').options!;
      const target = options.find((o) => !o.isOwnFake && o.id !== truthOptionId)!;
      missed = reduceBluff(
        missed,
        { playerId: voter.id, type: 'VOTE', payload: { optionId: target.id } },
        rng,
      );
    }
    expect(missed.phase).toBe('reveal');
    expect(bluffHostView(missed, 'ar').reveal!.readerBonus).toBe(true);

    // Game-over detail is localized for both host and player views.
    const winner = scored.players.find((p) => p.id === first.id)!;
    const over = {
      ...scored,
      phase: 'over' as const,
      winnerId: winner.id,
      detail: `${winner.name} wins with ${winner.score} points!`,
    };
    expect(bluffIsOver(over)).toEqual({
      winner: winner.id,
      detail: `${winner.name} wins with ${winner.score} points!`,
    });
    expect(bluffIsOver(over, 'en')).toEqual(bluffIsOver(over));
    expect(bluffIsOver(over, 'ar')).toEqual({
      winner: winner.id,
      detail: t('ar', 'bluff.winDetail', { name: winner.name, score: winner.score }),
    });
    expect(bluffHostView(over, 'ar').detail).toBe(
      t('ar', 'bluff.winDetail', { name: winner.name, score: winner.score }),
    );
    expect(bluffHostView(over, 'ar').winnerName).toBe(winner.name);
    expect(bluffPlayerView(over, first.id, 'ar').detail).toBe(
      t('ar', 'bluff.winDetail', { name: winner.name, score: winner.score }),
    );
    expect(bluffPlayerView(over, 'ghost', 'ar').you).toBeNull();
  });

  it('Signal Lost: localizes role labels, unknown-player fallback and outcome details', () => {
    expect(roleLabel('crew')).toBe('Crew');
    expect(roleLabel('medic')).toBe('Medic');
    expect(roleLabel('compromised')).toBe('Compromised');
    expect(roleLabel('crew', 'ar')).toBe(t('ar', 'role.crew'));
    expect(roleLabel('medic', 'ar')).toBe(t('ar', 'role.medic'));
    expect(roleLabel('compromised', 'ar')).toBe(t('ar', 'role.compromised'));
    for (const role of ['crew', 'medic', 'compromised'] as const) {
      expect(roleLabel(role, 'ar')).toMatch(ARABIC_SCRIPT);
    }

    const five = [
      { id: 'p1', name: 'Ava' },
      { id: 'p2', name: 'Ben' },
      { id: 'p3', name: 'Cleo' },
      { id: 'p4', name: 'Dara' },
      { id: 'p5', name: 'Eli' },
    ];
    const rng = mulberry32(21);
    let state = createSignalLost(five, rng);
    state = reduceSignalLost(
      state,
      { playerId: SYSTEM_ID, type: 'BEGIN', payload: { now: 1_000 } },
      rng,
    );
    expect(state.phase).toBe('night');

    // Default locale matches English output byte for byte.
    expect(signalPlayerView(state, 'p1')).toEqual(signalPlayerView(state, 'p1', 'en'));
    expect(signalHostView(state)).toEqual(signalHostView(state, 'en'));

    // Unknown seats receive a localized fallback name instead of an English string.
    expect(signalPlayerView(state, 'ghost').you.name).toBe('Unknown');
    expect(signalPlayerView(state, 'ghost', 'ar').you.name).toBe(t('ar', 'common.unknown'));

    const crewOver = { ...state, phase: 'over' as const, winner: 'crew' as const, detail: 'raw' };
    expect(signalIsOver(crewOver)).toEqual({
      winner: 'crew',
      detail: 'Every Compromised agent has been ejected. Crew wins!',
    });
    expect(signalIsOver(crewOver, 'en')).toEqual(signalIsOver(crewOver));
    expect(signalIsOver(crewOver, 'ar')).toEqual({
      winner: 'crew',
      detail: t('ar', 'signal.detail.crewWins'),
    });
    expect(signalHostView(crewOver, 'ar').detail).toBe(t('ar', 'signal.detail.crewWins'));
    expect(signalPlayerView(crewOver, 'p1', 'ar').detail).toBe(t('ar', 'signal.detail.crewWins'));

    const compromisedOver = {
      ...state,
      phase: 'over' as const,
      winner: 'compromised' as const,
      detail: 'raw',
    };
    expect(signalIsOver(compromisedOver, 'ar')!.detail).toBe(
      t('ar', 'signal.detail.compromisedWins'),
    );
    expect(signalHostView(compromisedOver, 'ar').detail).toBe(
      t('ar', 'signal.detail.compromisedWins'),
    );
    expect(signalHostView(compromisedOver, 'ar').detail).toMatch(ARABIC_SCRIPT);
    expect(JSON.stringify(signalHostView(compromisedOver, 'ar'))).toContain('"role"');
    // Revealed roles stay role ids; the client renders their localized labels.
    expect(
      signalHostView(compromisedOver, 'ar').players.every((p) => typeof p.role === 'string'),
    ).toBe(true);
  });
});
