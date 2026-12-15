import {interval, weekDays} from './presence.mjs';

// Construct deterministic fictional readings. No network, identity or storage access.
export function sampleWeek({minimumMinutes = 20, gap = false} = {}) {
  const sunday = '2026-12-06';
  const days = weekDays(sunday);
  const guestNetwork = 'demo-guest';
  const enrollments = [];
  const snapshots = [];
  const slots = new Map();
  for (let at = days[0].start; at < days[6].end; at += interval) {
    const complete = !(gap && at === days[3].start + 18 * 3600000);
    const slot = {at, network: guestNetwork, complete, devices: []};
    slots.set(at, slot);
    snapshots.push(slot);
  }
  function enroll(device, participant, opt = true) {
    enrollments.push({device, participant, from: days[0].start, until: days[6].end,
      optedIn: opt, verifiedAdult: true});
  }
  function visit(device, day, hour, minutes) {
    const start = days[day].start + hour * 3600000;
    for (let at = start; at <= start + minutes * 60000; at += interval) {
      slots.get(at).devices.push(device);
    }
  }
  for (let i = 0; i < 56; i++) {
    const phone = 'phone-' + i;
    enroll(phone, 'adult-' + i);
    if (i < 42) visit(phone, 0, 9, [15, 20, 30, 45, 60, 90][i % 6]);
    if (i % 4 === 0 || i >= 42) visit(phone, 3, 18, [10, 25, 35, 70, 55][i % 5]);
    if (i % 5 === 0) visit(phone, 6, 10, 45);
    if (i % 8 === 0) visit(phone, 1, 12, 20);
    if (i % 9 === 0) visit(phone, 2, 16, 50);
    if (i % 6 === 0) visit(phone, 4, 19, 30);
    if (i % 12 === 0) visit(phone, 5, 11, 15);
    if (i % 7 === 0) {
      enroll('tablet-' + i, 'adult-' + i);
      visit('tablet-' + i, 0, 11, 55);
    }
  }
  return {sunday, guestNetwork, minimumMinutes, enrollments, snapshots};
}
