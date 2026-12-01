/**
 * The operator's screen shows a live preview (target, efficiency, reject rate)
 * using src/utils/calculations.ts, while the server saves numbers worked out by
 * server/calculations.ts. They are two copies of the same formulas, so this
 * test makes sure they can never drift apart.
 */
import { describe, expect, it } from 'vitest';
import * as server from '../server/calculations.ts';
import * as screen from '../src/utils/calculations.ts';

const cycles = [0, 30, 45, 70, 75, 90, 137, -5];
const hours = [0, 1, 3.5, 4, 8, 8.5, -1];
const counts = [0, 1, 4, 99, 350, 384, 500];

describe('operator preview and server use the same formulas', () => {
  it('target quantity and hourly rate', () => {
    for (const c of cycles)
      for (const h of hours) {
        expect(screen.calculateTargetQuantity(c, h)).toBe(server.calculateTargetQuantity(c, h));
        const t = server.calculateTargetQuantity(c, h);
        expect(screen.calculateHourlyTargetRate(t, h)).toBe(server.calculateHourlyTargetRate(t, h));
      }
  });

  it('efficiency, reject rate, shortfall, above target and total produced', () => {
    for (const good of counts)
      for (const other of counts) {
        expect(screen.calculateProductionEfficiency(good, other)).toBe(server.calculateProductionEfficiency(good, other));
        expect(screen.calculateRejectRate(good, other)).toBe(server.calculateRejectRate(good, other));
        expect(screen.calculateShortfall(good, other)).toBe(server.calculateShortfall(good, other));
        expect(screen.calculateAboveTarget(good, other)).toBe(server.calculateAboveTarget(good, other));
        expect(screen.calculateTotalProduced(good, other)).toBe(server.calculateTotalProduced(good, other));
      }
  });

  it('stoppage duration conversion', () => {
    for (const v of [0, 0.5, 1.25, 45, 90, -3])
      for (const unit of ['minutes', 'hours'] as const)
        expect(screen.convertDurationToMinutes(v, unit)).toBe(server.convertDurationToMinutes(v, unit));
  });
});
