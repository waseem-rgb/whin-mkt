import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { RequirePermission } from '../identity/session-context.js';
import { sampleSize } from './stats-rules.js';

type Range = { field: string; min: number; max: number; integer?: boolean; optional?: boolean; below?: boolean };
const RANGES: readonly Range[] = [
  { field: 'baselinePct', min: 0.01, max: 99.99 },
  { field: 'minLiftPct', min: 0.1, max: 1000 },
  { field: 'variants', min: 2, max: 9, integer: true },
  { field: 'confidencePct', min: 80, max: 99.9 },
  { field: 'powerPct', min: 50, max: 99.9 },
  { field: 'dailyPeople', min: 1, max: 100_000_000, integer: true, optional: true },
];

/** M27-03: the sample-size calculator (pure arithmetic; nothing is stored). */
@Controller('experiments')
export class ExperimentsStatsController {
  @Post('sample-size')
  @HttpCode(200)
  @RequirePermission('campaigns:view')
  size(@Body() body: Record<string, unknown> | undefined) {
    const read: Record<string, number | null> = {};
    const problems: FieldProblem[] = [];
    for (const range of RANGES) {
      const value = body?.[range.field];
      if (value === null || value === undefined || value === '') {
        if (range.optional) read[range.field] = null;
        else problems.push({ field: range.field, code: 'field_required' });
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value) || value < range.min || value > range.max || (range.integer && !Number.isInteger(value))) {
        problems.push({ field: range.field, code: 'field_invalid' });
        continue;
      }
      read[range.field] = value;
    }
    if (problems.length) throw ApiError.invalidFields(problems);
    const answer = sampleSize({ baselinePct: read.baselinePct!, minLiftPct: read.minLiftPct!, variants: read.variants!, confidencePct: read.confidencePct!, powerPct: read.powerPct!, dailyPeople: read.dailyPeople ?? null });
    // A lift that pushes the rate to 100% or more cannot be measured.
    if (!answer) throw ApiError.invalidFields([{ field: 'minLiftPct', code: 'field_invalid' }]);
    return answer;
  }
}
