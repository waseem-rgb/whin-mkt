// M16: the survey rules with no database (categories, NPS, logic, answers, CSV, the fake themes).
import { describe, expect, it } from 'vitest';
import { categoryOf, checkAnswers, csvCell, isShown, npsOf, quarterOf, readQuestions, scoreOf, TEMPLATES } from './survey-rules.js';
import { fakeSurveyThemes } from './survey-themes-fake.js';

describe('survey rules (M16)', () => {
  it('NPS and CSAT categories, and the NPS figure', () => {
    expect([0, 6, 7, 8, 9, 10].map((n) => categoryOf('nps', n))).toEqual(['detractor', 'detractor', 'passive', 'passive', 'promoter', 'promoter']);
    expect([1, 2, 3, 4, 5].map((n) => categoryOf('csat', n))).toEqual(['detractor', 'detractor', 'passive', 'promoter', 'promoter']);
    expect(npsOf({ promoter: 3, passive: 1, detractor: 3 })).toBe(0);
    expect(npsOf({ promoter: 6, passive: 2, detractor: 2 })).toBe(40);
    expect(npsOf({ promoter: 0, passive: 0, detractor: 0 })).toBeNull();
    expect(quarterOf('2026-12-04')).toBe('2026-Q4');
    expect(quarterOf('2027-01-01')).toBe('2027-Q1');
  });

  it('the templates have EN/AR/HI words for every question', () => {
    for (const template of Object.values(TEMPLATES)) {
      for (const texts of [template.title, template.thanks, ...template.questions.map((q) => q.label)]) expect(Object.keys(texts).sort()).toEqual(['ar', 'en', 'hi']);
    }
  });

  it('logic: show-if must point back to an earlier question and its possible answers', () => {
    const problems: { field: string; code: string }[] = [];
    const questions = readQuestions(
      [
        { key: 'nps', type: 'nps', label: { en: 'Score' }, required: true },
        { key: 'why', type: 'text', label: { en: 'Why low?' }, required: true, showIf: { question: 'nps', in: ['detractor'] } },
        { key: 'bad', type: 'text', label: { en: 'x' }, required: false, showIf: { question: 'nps', in: ['11'] } },
      ],
      problems as never,
    );
    expect(problems).toEqual([{ field: 'questions.2.showIf', code: 'survey_logic_invalid' }]);
    expect(isShown(questions, 'why', { nps: 3 })).toBe(true);
    expect(isShown(questions, 'why', { nps: 9 })).toBe(false);
    // Hidden answers go; shown required ones are needed.
    expect(checkAnswers(questions.slice(0, 2), { nps: 10, why: 'x' }).answers).toEqual({ nps: 10 });
    expect(checkAnswers(questions.slice(0, 2), { nps: 2 }).problems).toEqual([{ field: 'answers.why', code: 'field_required' }]);
    expect(scoreOf(questions, { nps: 2, why: 'slow' })).toEqual({ score: 2, category: 'detractor' });
  });

  it('CSV cells are quoted and formulas defused; the fake themes are deterministic', () => {
    expect(csvCell('=SUM(A1)')).toBe(`"'=SUM(A1)"`);
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(['a', 'b'])).toBe('"a; b"');
    const answer = fakeSurveyThemes({ comments: ['Delivery was late', 'Too expensive', 'late courier'], language: 'en' });
    expect(answer.themes).toEqual([
      { label: 'Delivery and timing', count: 2, sentiment: 'negative' },
      { label: 'Price and offers', count: 1, sentiment: 'negative' },
    ]);
  });
});
