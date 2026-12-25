import { describe, expect, it } from 'vitest';
import { BLUFF_QUESTIONS } from '../games/bluff/questions';
import { arBluffQuestions } from './ar-content';

const ARABIC_SCRIPT = /[\u0600-\u06FF]/u;

function normalize(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

describe('Arabic Bluff question bank', () => {
  it('has at least 60 questions and stays index-aligned with the English bank', () => {
    expect(arBluffQuestions.length).toBeGreaterThanOrEqual(60);
    // The engine keys localized questions by the English bank's index, so a
    // change in the English bank must be mirrored here (this test fails if not).
    expect(arBluffQuestions.length).toBe(BLUFF_QUESTIONS.length);
    expect(BLUFF_QUESTIONS.length).toBeGreaterThanOrEqual(60);
  });

  it('contains clean, unique, natively Arabic questions with short answers', () => {
    const seenQuestions = new Set<string>();
    for (const [index, entry] of arBluffQuestions.entries()) {
      expect(typeof entry.question, `#${index} question type`).toBe('string');
      expect(typeof entry.answer, `#${index} answer type`).toBe('string');
      expect(entry.question.trim(), `#${index} question`).toBe(entry.question);
      expect(entry.answer.trim(), `#${index} answer`).toBe(entry.answer);
      expect(entry.question.length, `#${index} question length`).toBeGreaterThan(5);
      expect(entry.question.length, `#${index} question length`).toBeLessThanOrEqual(160);
      expect(entry.answer.length, `#${index} answer length`).toBeGreaterThan(0);
      expect(entry.answer.length, `#${index} answer length`).toBeLessThanOrEqual(60);
      expect(entry.question, `#${index} question must be Arabic`).toMatch(ARABIC_SCRIPT);
      // No stray double spaces or control characters.
      expect(entry.question).not.toMatch(/\s{2,}|[\u0000-\u001f]/);
      expect(entry.answer).not.toMatch(/\s{2,}|[\u0000-\u001f]/);

      const key = normalize(entry.question);
      expect(seenQuestions.has(key), `duplicate Arabic question: ${entry.question}`).toBe(false);
      seenQuestions.add(key);
    }
  });

  it('is written natively rather than copied from the English bank', () => {
    const englishQuestions = new Set(BLUFF_QUESTIONS.map((q) => normalize(q.question)));
    const englishAnswers = new Set(BLUFF_QUESTIONS.map((q) => normalize(q.answer)));
    const overlappingQuestions = arBluffQuestions.filter((q) => englishQuestions.has(normalize(q.question)));
    expect(overlappingQuestions).toEqual([]);

    // Most answers (the short ones too) differ from the English bank at the same slot,
    // because the Arabic bank is its own set of questions, not a translation.
    const differing = arBluffQuestions.filter(
      (q, index) => normalize(q.answer) !== normalize(BLUFF_QUESTIONS[index]!.answer),
    );
    expect(differing.length).toBeGreaterThan(arBluffQuestions.length * 0.8);
    // And the Arabic questions do not merely ask for the English answers.
    const askingForEnglishAnswers = arBluffQuestions.filter((q) =>
      englishAnswers.has(normalize(q.answer)),
    );
    expect(askingForEnglishAnswers.length).toBeLessThan(arBluffQuestions.length * 0.25);
  });

  it('keeps the English bank untouched (ships 70 questions with non-empty fields)', () => {
    expect(BLUFF_QUESTIONS).toHaveLength(70);
    expect(BLUFF_QUESTIONS[0]).toEqual({
      question: 'What is the only mammal capable of true, sustained flight?',
      answer: 'Bat',
    });
    for (const entry of BLUFF_QUESTIONS) {
      expect(entry.question.length).toBeGreaterThan(0);
      expect(entry.answer.length).toBeGreaterThan(0);
    }
  });
});
