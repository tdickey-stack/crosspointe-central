import React from 'react';
import { isCreativeNetMetric } from '../../functions/reporting/creative-model.js';

const higherIsBetter = new Set([
  'total-sunday', 'combined-worship', 'children', 'first-service', 'second-service', 'offering', 'baptisms',
  'group-members', 'group-attendance', 'groups-small-members', 'groups-active-adults-90d',
  'groups-small-attendees-90d', 'groups-small-visits-90d',
  'creative-web-users', 'creative-newsletter-open-rate', 'creative-yt-engagement', 'creative-yt-net',
]);
export const changeDescriptions = {
  good: 'Above comparison range', monitor: 'Within comparison range', bad: 'Below comparison range',
};
export const budgetDescriptions = { good: 'Budget met', monitor: 'Near target', bad: 'Below target' };
export const monitorPercent = 5;

export function changeStatus(metric, value, reference) {
  if (!higherIsBetter.has(metric.id) || !Number.isFinite(value) || !Number.isFinite(reference) || reference <= 0) return null;
  if (isCreativeNetMetric(metric.id) && value < 0) return null;
  // Multiplication avoids rounding the percentage before classifying the reading.
  const actual = value * 100;
  const allowance = Number.EPSILON * Math.max(Math.abs(actual), reference * 100) * 4;
  if (actual > reference * (100 + monitorPercent) + allowance) return 'good';
  if (actual < reference * (100 - monitorPercent) - allowance) return 'bad';
  return 'monitor';
}

export function budgetStatus(actual, budget) {
  if (!Number.isFinite(actual) || !Number.isFinite(budget) || budget <= 0) return null;
  const cents = (amount) => BigInt(amount.toFixed(2).replace('.', ''));
  const actualCents = cents(actual);
  const budgetCents = cents(budget);
  if (actualCents >= budgetCents) return 'good';
  return actualCents * 20n >= budgetCents * 19n ? 'monitor' : 'bad';
}

export function DeltaNumber({ status, children }) {
  return status ? <span data-score-status={status}>{children}</span> : children;
}
