// Run: node test.js  (checks the booking, refund, completion and rating rules)
const assert = require('assert');
const S = require('./app.js');
const H = 3600000, now = Date.now();
const offer = (s, t) => s.offers.find(o => o.title.startsWith(t));
const book = (s, m, t, h) => {
  const o = offer(s, t);
  return S.bookSession(s, m, o.id, o.slots.find(x => Date.parse(x.start) === now + h * H).id, now);
};
const mine = (s, m, cost) => s.bookings.find(b => b.learnerId === m && b.cost === cost);
const fresh = () => S.seedState(now);

let s = fresh();
assert.strictEqual(book(s, 'm-aarav', 'Python', 26).balance, 7);
assert.strictEqual(book(fresh(), 'm-rohan', 'Data', 6).code, 'insufficient-credits');
assert.strictEqual(book(fresh(), 'm-aarav', 'HTML', 30).code, 'own-offer');
assert.strictEqual(book(fresh(), 'm-aarav', 'Python', 1).code, 'slot-taken');
assert.strictEqual(book(fresh(), 'm-aarav', 'Python', -0.5).code, 'past-slot');
assert.strictEqual(book(fresh(), 'm-kabir', 'HTML', 30).code, 'booking-limit');
assert.strictEqual(book(fresh(), 'm-rohan', 'HTML', 5).code, 'overlap');

s = fresh();
let b = book(s, 'm-aarav', 'JavaScript', 27).booking;
assert.strictEqual(S.cancelBooking(s, b.id, 'm-aarav', Date.parse(b.start) - 5 * H).refund, 4);
assert.strictEqual(book(s, 'm-aarav', 'JavaScript', 27).ok, true, 'cancelled slot reopens');
assert.strictEqual(S.refundFor({ start: new Date(now + 2 * H).toISOString(), cost: 3 }, now), 3);

s = fresh();
assert.strictEqual(S.cancelBooking(s, mine(s, 'm-meera', 3).id, 'm-meera', now).refund, 1);
s = fresh();
assert.strictEqual(S.cancelBooking(s, mine(s, 'm-meera', 3).id, 'm-meera', now + 2 * H).code, 'started');

s = fresh();
b = mine(s, 'm-meera', 3);
assert.strictEqual(S.completeBooking(s, b.id, 'm-priya', now).code, 'not-started');
b = mine(s, 'm-rohan', 3);
assert.strictEqual(S.completeBooking(s, b.id, 'm-priya', now).balance, 11);
assert.strictEqual(S.cancelBooking(s, b.id, 'm-rohan', now).code, 'not-booked');
assert.strictEqual(S.rateBooking(s, b.id, 'm-rohan', 5, now).ok, true);
assert.strictEqual(S.rateBooking(s, b.id, 'm-rohan', 5, now).code, 'already-rated');

const make = slots => S.createOffer(fresh(), 'm-aarav',
  { title: 'Test', category: 'Music', level: 'Beginner', duration: 30, cost: 2, slots }, now);
assert.strictEqual(make([]).code, 'no-slots');
assert.strictEqual(make([new Date(now + 169 * H).toISOString()]).code, 'slot-too-far');
assert.strictEqual(make([new Date(now + 167 * H).toISOString()]).ok, true);

// a completed session that is still running must still block an overlapping booking
s = fresh();
b = book(s, 'm-aarav', 'JavaScript', 3).booking;
S.completeBooking(s, b.id, 'm-kabir', now + 3.1 * H);
const o = S.createOffer(s, 'm-priya', { title: 'Clash', category: 'Music', level: 'Beginner',
  duration: 30, cost: 1, slots: [new Date(now + 3.5 * H).toISOString()] }, now).offer;
assert.strictEqual(S.bookSession(s, 'm-aarav', o.id, o.slots[0].id, now + 3.2 * H).code, 'overlap');
console.log('All rule checks passed.');
