'use strict';
/* SkillSwap — Peer Skill Exchange & Time-Credit Platform
   Roll Number: 2601070017 · Ankit Kaushik Sharma
   All booking / cancellation / completion rules live in this one core section,
   so the wallet and the ledger can never disagree.
   Security: no unsafe HTML injection anywhere — every user-supplied string is rendered
   with textContent. No external scripts, no secrets, demo data only. */

var STARTING_CREDITS = 10;
var MAX_ACTIVE_BOOKINGS = 3;
var FULL_REFUND_WINDOW_MS = 2 * 60 * 60 * 1000;
var SLOT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
var MIN_COST = 1;
var MAX_COST = 5;
var CATEGORIES = ['Programming', 'Design', 'Music', 'Language', 'Business', 'Academics', 'Creative', 'Wellness'];
var LEVELS = ['Beginner', 'Intermediate', 'Advanced'];
var DURATIONS = [30, 60];
var STORAGE_KEY = 'skillswap_v1_2601070017';

/* ---------------- Core helpers ---------------- */
function memberById(state, id) {
  for (var i = 0; i < state.members.length; i++) if (state.members[i].id === id) return state.members[i];
  return null;
}
function offerById(state, id) {
  for (var i = 0; i < state.offers.length; i++) if (state.offers[i].id === id) return state.offers[i];
  return null;
}
function bookingById(state, id) {
  for (var i = 0; i < state.bookings.length; i++) if (state.bookings[i].id === id) return state.bookings[i];
  return null;
}
function ledgerSum(state, memberId) {
  var sum = 0;
  state.ledger.forEach(function (entry) { if (entry.memberId === memberId) sum += entry.amount; });
  return sum;
}
/* Balance is never stored separately: it is always 10 + sum of ledger. */
function balanceOf(state, memberId) { return STARTING_CREDITS + ledgerSum(state, memberId); }
function activeBookings(state, learnerId) {
  return state.bookings.filter(function (b) { return b.learnerId === learnerId && b.status === 'Booked'; });
}
function slotBooking(state, slotId) {
  for (var i = 0; i < state.bookings.length; i++) {
    var b = state.bookings[i];
    if (b.slotId === slotId && b.status !== 'Cancelled') return b;
  }
  return null;
}
function isSlotTaken(state, slotId) { return slotBooking(state, slotId) !== null; }
function openSlots(state, offer, nowMs) {
  return offer.slots.filter(function (slot) {
    return Date.parse(slot.start) > nowMs && !isSlotTaken(state, slot.id);
  });
}
function averageRating(offer) {
  return offer.ratingCount > 0 ? offer.ratingSum / offer.ratingCount : 0;
}
function addLedger(state, memberId, type, amount, booking, offerTitle, nowMs) {
  state.counters.ledger += 1;
  state.ledger.push({
    id: 'TXN-' + state.counters.ledger,
    memberId: memberId,
    type: type,
    amount: amount,
    bookingId: booking ? booking.id : '',
    offerTitle: offerTitle || '',
    createdAt: new Date(nowMs).toISOString()
  });
}
function fail(code, message) { return { ok: false, code: code, message: message }; }

/* ---------------- Booking rules (all five blocks) ---------------- */
function validateBooking(state, learnerId, offerId, slotId, nowMs) {
  var learner = memberById(state, learnerId);
  var offer = offerById(state, offerId);
  if (!learner) return fail('no-member', 'Please select a demo member first.');
  if (!offer) return fail('no-offer', 'This offer no longer exists.');
  var slot = null;
  offer.slots.forEach(function (s) { if (s.id === slotId) slot = s; });
  if (!slot) return fail('no-slot', 'Please choose a time slot first.');

  /* Block 1: booking your own offer */
  if (offer.mentorId === learnerId) {
    return fail('own-offer', 'You cannot book your own offer. Switch to another demo member to book this session.');
  }
  var startMs = Date.parse(slot.start);
  /* Block 2a: slot in the past */
  if (!(startMs > nowMs)) {
    return fail('past-slot', 'This time slot is in the past. Please choose a future slot.');
  }
  /* Block 2b: slot already taken (one learner per slot) */
  if (isSlotTaken(state, slot.id)) {
    return fail('slot-taken', 'Slot unavailable — another learner has already booked this time slot. Please choose a different slot.');
  }
  /* Block 3: maximum 3 active bookings */
  var active = activeBookings(state, learnerId);
  if (active.length >= MAX_ACTIVE_BOOKINGS) {
    return fail('booking-limit', 'Booking limit reached — you already have ' + MAX_ACTIVE_BOOKINGS + ' active bookings. Cancel or complete one before booking another.');
  }
  /* Block 4: not enough credits */
  var balance = balanceOf(state, learnerId);
  if (balance < offer.cost) {
    return fail('insufficient-credits', 'Not enough credits — this session costs ' + offer.cost + ' credits but your balance is ' + balance + '. Teach a session to earn more.');
  }
  /* Block 5: overlapping session */
  var endMs = startMs + offer.duration * 60000;
  var held = state.bookings.filter(function (b) { return b.learnerId === learnerId && b.status !== 'Cancelled'; });
  for (var i = 0; i < held.length; i++) {
    var otherStart = Date.parse(held[i].start);
    var otherEnd = otherStart + held[i].duration * 60000;
    if (startMs < otherEnd && otherStart < endMs) {
      return fail('overlap', 'Time clash — you already have a session ("' + held[i].offerTitle + '") that overlaps this time. Please choose a different slot.');
    }
  }
  return { ok: true, offer: offer, slot: slot };
}

function bookSession(state, learnerId, offerId, slotId, nowMs) {
  var check = validateBooking(state, learnerId, offerId, slotId, nowMs);
  if (!check.ok) return check;
  var offer = check.offer;
  state.counters.booking += 1;
  var booking = {
    id: 'SS-' + state.counters.booking,
    offerId: offer.id,
    offerTitle: offer.title,
    learnerId: learnerId,
    mentorId: offer.mentorId,
    slotId: check.slot.id,
    start: check.slot.start,
    duration: offer.duration,
    cost: offer.cost,
    status: 'Booked',
    rating: null,
    refund: null,
    createdAt: new Date(nowMs).toISOString()
  };
  state.bookings.push(booking);
  /* Credits are deducted immediately and recorded in the ledger. */
  addLedger(state, learnerId, 'Booking', -offer.cost, booking, offer.title, nowMs);
  return { ok: true, booking: booking, balance: balanceOf(state, learnerId) };
}

/* ---------------- Cancellation: the 2-hour rule ---------------- */
function refundFor(booking, nowMs) {
  var msBeforeStart = Date.parse(booking.start) - nowMs;
  return msBeforeStart >= FULL_REFUND_WINDOW_MS ? booking.cost : Math.floor(booking.cost / 2);
}
function cancelBooking(state, bookingId, actorId, nowMs) {
  var booking = bookingById(state, bookingId);
  if (!booking) return fail('no-booking', 'This booking no longer exists.');
  if (booking.learnerId !== actorId) return fail('not-learner', 'Only the learner who booked this session can cancel it.');
  if (booking.status !== 'Booked') {
    return fail('not-booked', 'This session cannot be cancelled because it is already ' + booking.status + '. Only a Booked session can be cancelled.');
  }
  if (nowMs >= Date.parse(booking.start)) {
    return fail('started', 'This session has already started, so it can no longer be cancelled.');
  }
  var refund = refundFor(booking, nowMs);
  booking.status = 'Cancelled';
  booking.refund = refund;
  booking.cancelledAt = new Date(nowMs).toISOString();
  /* Refund is recorded in the ledger; the slot becomes available again
     because slotBooking() ignores Cancelled bookings. */
  addLedger(state, booking.learnerId, 'Refund', refund, booking, booking.offerTitle, nowMs);
  return { ok: true, booking: booking, refund: refund, balance: balanceOf(state, booking.learnerId) };
}

/* ---------------- Completion: credits move to the mentor ---------------- */
function completeBooking(state, bookingId, actorId, nowMs) {
  var booking = bookingById(state, bookingId);
  if (!booking) return fail('no-booking', 'This booking no longer exists.');
  if (booking.mentorId !== actorId) return fail('not-mentor', 'Only the mentor of this session can mark it completed.');
  if (booking.status === 'Cancelled') {
    return fail('cancelled', 'A cancelled session cannot be marked completed.');
  }
  if (booking.status !== 'Booked') {
    return fail('not-booked', 'This session is already ' + booking.status + '.');
  }
  if (nowMs < Date.parse(booking.start)) {
    return fail('not-started', 'This session has not started yet. You can mark it completed only after its start time.');
  }
  booking.status = 'Completed';
  booking.completedAt = new Date(nowMs).toISOString();
  /* Credits reach the mentor only now — never at booking time. */
  addLedger(state, booking.mentorId, 'Earning', booking.cost, booking, booking.offerTitle, nowMs);
  return { ok: true, booking: booking, balance: balanceOf(state, booking.mentorId) };
}

/* ---------------- Rating: once, 1 to 5, after completion ---------------- */
function rateBooking(state, bookingId, actorId, rating, nowMs) {
  var booking = bookingById(state, bookingId);
  if (!booking) return fail('no-booking', 'This booking no longer exists.');
  if (booking.learnerId !== actorId) return fail('not-learner', 'Only the learner who attended this session can rate it.');
  if (booking.status !== 'Completed') {
    return fail('not-completed', 'You can rate a session only after it is completed.');
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return fail('bad-rating', 'Please choose a rating between 1 and 5 stars.');
  }
  if (booking.rating !== null && booking.rating !== undefined) {
    return fail('already-rated', 'You have already rated this session ' + booking.rating + ' out of 5. Each completed session can be rated only once.');
  }
  booking.rating = rating;
  booking.ratedAt = new Date(nowMs).toISOString();
  var offer = offerById(state, booking.offerId);
  if (offer) { offer.ratingSum += rating; offer.ratingCount += 1; }
  return { ok: true, booking: booking, average: offer ? averageRating(offer) : rating };
}

/* ---------------- Creating an offer ---------------- */
function createOffer(state, mentorId, input, nowMs) {
  if (!memberById(state, mentorId)) return fail('no-member', 'Please select a demo member first.');
  var title = String(input.title || '').trim();
  var description = String(input.description || '').trim();
  var category = String(input.category || '');
  var level = String(input.level || '');
  var duration = Number(input.duration);
  var cost = Number(input.cost);
  var slotStarts = Array.isArray(input.slots) ? input.slots : [];

  if (title.length < 3) return fail('bad-title', 'Please enter a skill title of at least 3 characters.');
  if (title.length > 80) return fail('bad-title', 'Skill title must be 80 characters or less.');
  if (description.length > 220) return fail('bad-description', 'Description must be 220 characters or less.');
  if (CATEGORIES.indexOf(category) === -1) return fail('bad-category', 'Please select a valid category.');
  if (LEVELS.indexOf(level) === -1) return fail('bad-level', 'Please select a level: Beginner, Intermediate or Advanced.');
  if (DURATIONS.indexOf(duration) === -1) return fail('bad-duration', 'Duration must be 30 or 60 minutes.');
  if (!Number.isInteger(cost) || cost < MIN_COST || cost > MAX_COST) {
    return fail('bad-cost', 'Credit cost must be a whole number between 1 and 5.');
  }
  if (slotStarts.length < 1) return fail('no-slots', 'Please add at least one time slot for your offer.');
  if (slotStarts.length > 10) return fail('too-many-slots', 'Please add at most 10 time slots.');
  var seen = {};
  var slots = [];
  for (var i = 0; i < slotStarts.length; i++) {
    var ms = Date.parse(slotStarts[i]);
    if (!isFinite(ms)) return fail('bad-slot', 'One of the time slots is not a valid date and time.');
    if (ms <= nowMs) return fail('past-slot', 'Time slots must be in the future. Please remove any past slot.');
    if (ms > nowMs + SLOT_WINDOW_MS) return fail('slot-too-far', 'Time slots must be within the next 7 days.');
    if (seen[ms]) return fail('duplicate-slot', 'The same time slot was added twice. Please keep each slot unique.');
    seen[ms] = true;
    state.counters.slot += 1;
    slots.push({ id: 'slot-' + state.counters.slot, start: new Date(ms).toISOString() });
  }
  slots.sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); });
  state.counters.offer += 1;
  var offer = {
    id: 'offer-' + state.counters.offer,
    mentorId: mentorId,
    title: title,
    description: description || 'A peer learning session on SkillSwap.',
    category: category,
    level: level,
    duration: duration,
    cost: cost,
    ratingSum: 0,
    ratingCount: 0,
    slots: slots
  };
  state.offers.push(offer);
  return { ok: true, offer: offer };
}

/* ---------------- Seed demo data ----------------
   Slots are created relative to "now" so the demo always works:
   one session has just started (mentor can complete it), one starts
   in 1 hour (50% refund demo), one offer is Fully Booked, one member
   already holds 3 active bookings (limit demo) and one member has
   only 4 credits (insufficient-credits demo). */
function seedState(nowMs) {
  var HOUR = 3600000;
  var state = {
    version: 1,
    currentMemberId: 'm-aarav',
    members: [
      { id: 'm-aarav', name: 'Aarav Mehta', color: '#0f766e' },
      { id: 'm-priya', name: 'Priya Sharma', color: '#7c3aed' },
      { id: 'm-kabir', name: 'Kabir Singh', color: '#b45309' },
      { id: 'm-meera', name: 'Meera Nair', color: '#be185d' },
      { id: 'm-rohan', name: 'Rohan Verma', color: '#1d4ed8' },
      { id: 'm-sana', name: 'Sana Khan', color: '#067647' }
    ],
    offers: [],
    bookings: [],
    ledger: [],
    counters: { booking: 1000, offer: 0, slot: 0, ledger: 0 }
  };
  /* mentor, title, description, category, level, duration, cost, ratingSum, ratingCount, slot offsets (hours) */
  var defs = [
    ['m-priya', 'Python Basics: Functions & Loops', 'Write your first functions, loops and small programs with confidence.', 'Programming', 'Beginner', 60, 3, 24, 5, [-0.5, 1, 26, 50]],
    ['m-kabir', 'JavaScript DOM in Practice', 'Select, change and react to page elements — buttons, forms and lists.', 'Programming', 'Intermediate', 60, 4, 47, 10, [3, 27, 51, 75]],
    ['m-meera', 'Figma UI Design Essentials', 'Frames, auto-layout and your first clean app screen, step by step.', 'Design', 'Beginner', 60, 3, 49, 10, [5, 29, 53, 77]],
    ['m-rohan', 'Guitar Chords for Beginners', 'The five chords behind hundreds of songs, with smooth changes.', 'Music', 'Beginner', 30, 2, 23, 5, [4, 28, 52, 100]],
    ['m-sana', 'Spoken English Confidence', 'Everyday conversation practice with gentle correction and new phrases.', 'Language', 'Beginner', 30, 2, 48, 10, [5, 26, 49, 73]],
    ['m-aarav', 'HTML & CSS Portfolio Page', 'Build and style a one-page portfolio you can actually share.', 'Programming', 'Beginner', 60, 3, 47, 10, [5, 30, 54, 102]],
    ['m-priya', 'Data Structures: Arrays & Strings', 'The patterns behind most coding-round questions, with practice.', 'Programming', 'Intermediate', 60, 5, 49, 10, [6, 31, 55, 79]],
    ['m-kabir', 'React Components Crash Course', 'Props, state and reusable components for real projects.', 'Programming', 'Advanced', 60, 5, 48, 10, [7, 32, 56, 104]],
    ['m-meera', 'Canva Poster Design', 'Design a poster that looks professional in under 30 minutes.', 'Design', 'Beginner', 30, 1, 18, 4, [3, 24, 48, 72]],
    ['m-rohan', 'Excel Formulas & Pivot Tables', 'SUMIFS, VLOOKUP and pivot tables for everyday data work.', 'Business', 'Intermediate', 60, 3, 46, 10, [8, 33, 57, 81]],
    ['m-sana', 'Hindi to English Translation Practice', 'Translate real sentences naturally, not word by word.', 'Language', 'Intermediate', 30, 2, 47, 10, [9, 34, 58, 106]],
    ['m-aarav', 'Photography with Your Phone', 'Light, framing and editing tricks using only your phone camera.', 'Creative', 'Beginner', 30, 2, 22, 5, [10, 35, 59, 83]],
    ['m-meera', 'Maths: Algebra Problem Solving', 'Equations and word problems made simple with worked examples.', 'Academics', 'Intermediate', 60, 3, 48, 10, [11, 36, 60, 108]],
    ['m-kabir', 'Public Speaking & Presentation', 'Structure a talk, calm the nerves and hold the room.', 'Business', 'Beginner', 30, 2, 46, 10, [30, 50, 74]],
    ['m-sana', 'Yoga & Morning Stretch Routine', 'A gentle 30-minute routine to start the day with energy.', 'Wellness', 'Beginner', 30, 1, 49, 10, [30, 55, 78, 126]]
  ];
  defs.forEach(function (d) {
    state.counters.offer += 1;
    var offer = {
      id: 'offer-' + state.counters.offer,
      mentorId: d[0], title: d[1], description: d[2], category: d[3], level: d[4],
      duration: d[5], cost: d[6], ratingSum: d[7], ratingCount: d[8],
      slots: d[9].map(function (offsetHours) {
        state.counters.slot += 1;
        return { id: 'slot-' + state.counters.slot, start: new Date(nowMs + offsetHours * HOUR).toISOString() };
      })
    };
    state.offers.push(offer);
  });
  function seedBooking(learnerId, offerTitle, offsetHours) {
    var offer = null;
    state.offers.forEach(function (o) { if (o.title === offerTitle) offer = o; });
    var target = nowMs + offsetHours * HOUR;
    var slot = null;
    offer.slots.forEach(function (s) { if (Date.parse(s.start) === target) slot = s; });
    state.counters.booking += 1;
    var booking = {
      id: 'SS-' + state.counters.booking,
      offerId: offer.id, offerTitle: offer.title,
      learnerId: learnerId, mentorId: offer.mentorId, slotId: slot.id,
      start: slot.start, duration: offer.duration, cost: offer.cost,
      status: 'Booked', rating: null, refund: null,
      createdAt: new Date(Math.min(nowMs - HOUR, target - 2 * HOUR)).toISOString()
    };
    state.bookings.push(booking);
    addLedger(state, learnerId, 'Booking', -offer.cost, booking, offer.title, Date.parse(booking.createdAt));
    return booking;
  }
  seedBooking('m-rohan', 'Python Basics: Functions & Loops', -0.5); /* started: Priya can complete it */
  seedBooking('m-meera', 'Python Basics: Functions & Loops', 1);    /* 50% refund demo (cost 3 -> refund 1) */
  seedBooking('m-meera', 'Spoken English Confidence', 26);           /* full refund demo */
  seedBooking('m-kabir', 'Canva Poster Design', 3);                 /* Kabir: 3 active bookings */
  seedBooking('m-kabir', 'Spoken English Confidence', 5);
  seedBooking('m-kabir', 'Yoga & Morning Stretch Routine', 30);
  seedBooking('m-rohan', 'Figma UI Design Essentials', 5);          /* Rohan: 4 credits left, overlap base */
  seedBooking('m-priya', 'Public Speaking & Presentation', 30);     /* Fully Booked offer */
  seedBooking('m-sana', 'Public Speaking & Presentation', 50);
  seedBooking('m-meera', 'Public Speaking & Presentation', 74);
  return state;
}

function isValidState(s) {
  return !!s && Array.isArray(s.members) && Array.isArray(s.offers) &&
    Array.isArray(s.bookings) && Array.isArray(s.ledger) && !!s.counters &&
    s.members.length > 0 && !!memberById(s, s.currentMemberId);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    STARTING_CREDITS: STARTING_CREDITS, MAX_ACTIVE_BOOKINGS: MAX_ACTIVE_BOOKINGS,
    seedState: seedState, balanceOf: balanceOf, ledgerSum: ledgerSum,
    activeBookings: activeBookings, openSlots: openSlots, averageRating: averageRating,
    validateBooking: validateBooking, bookSession: bookSession,
    cancelBooking: cancelBooking, refundFor: refundFor,
    completeBooking: completeBooking, rateBooking: rateBooking,
    createOffer: createOffer, isValidState: isValidState,
    memberById: memberById, offerById: offerById, bookingById: bookingById
  };
}

/* ================================================================
   UI layer — rendering only. Every rule check goes through the
   core functions above, never through button states alone.
   ================================================================ */
if (typeof document !== 'undefined') {
  var state = loadState();
  var draftSlots = [];
  var modalState = { offerId: null, slotId: null };
  var resetArmed = false;
  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function loadState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (isValidState(parsed)) return parsed;
      }
    } catch (e) { /* corrupted storage falls back to fresh seed */ }
    var fresh = seedState(Date.now());
    saveState(fresh);
    return fresh;
  }
  function saveState(s) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s || state)); } catch (e) { /* storage full/blocked: app still works in memory */ }
  }
  function now() { return Date.now(); }
  function currentMember() { return memberById(state, state.currentMemberId); }

  /* Safe DOM builder: text always goes through textContent. */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function $(id) { return document.getElementById(id); }
  function initials(name) {
    return name.split(' ').map(function (p) { return p.charAt(0); }).join('').slice(0, 2).toUpperCase();
  }
  function fmtDateTime(iso) {
    return new Intl.DateTimeFormat('en-IN', {
      weekday: 'short', day: 'numeric', month: 'short',
      hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date(iso));
  }
  function fmtDate(iso) {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true
    }).format(new Date(iso));
  }
  function relativeLabel(iso) {
    var diff = Date.parse(iso) - now();
    var mins = Math.round(diff / 60000);
    if (mins < -90) return Math.round(-mins / 60) + ' hr ago';
    if (mins < 0) return 'started ' + (-mins) + ' min ago';
    if (mins < 60) return 'in ' + mins + ' min';
    if (mins < 60 * 36) return 'in ' + Math.round(mins / 60) + ' hr';
    return 'in ' + Math.round(mins / 1440) + ' days';
  }
  function shake(node) {
    if (!node || reducedMotion) return;
    node.classList.remove('shake');
    void node.offsetWidth;
    node.classList.add('shake');
  }

  /* ---------- Toasts (enter smooth, leave faster) ---------- */
  function toast(message, kind) {
    var stack = $('toastStack');
    var t = el('div', 'toast' + (kind ? ' ' + kind : ''), message);
    stack.appendChild(t);
    window.setTimeout(function () {
      t.classList.add('leaving');
      window.setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 240);
    }, 4200);
  }

  /* Apple-style liquid glass pill: "Now viewing as ..." */
  function glassToast(member) {
    var t = el('div', 'toast glass');
    var face = el('span', 'toast-avatar', initials(member.name));
    face.style.background = member.color;
    t.appendChild(face);
    t.appendChild(el('span', null, 'Now viewing as'));
    t.appendChild(el('span', 'toast-name', member.name));
    document.body.appendChild(t);
    window.setTimeout(function () {
      t.classList.add('leaving');
      window.setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 260);
    }, 2600);
  }

  /* ---------- Confetti (scatter naturally, few settle) ---------- */
  function confettiBurst(x, y) {
    if (reducedMotion) return;
    var canvas = $('confettiCanvas');
    var ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    var colors = ['#2563eb', '#171717', '#93c5fd', '#f59e0b'];
    var pieces = [];
    for (var i = 0; i < 90; i++) {
      pieces.push({
        x: x, y: y,
        vx: (Math.random() - 0.5) * 13,
        vy: -(Math.random() * 10 + 5),
        size: Math.random() * 7 + 4,
        color: colors[i % colors.length],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        settle: Math.random() < 0.08
      });
    }
    var start = null;
    function frame(ts) {
      if (!start) start = ts;
      var elapsed = ts - start;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      pieces.forEach(function (p) {
        p.vy += 0.32;
        p.vx *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.settle && p.y > y + 46) { p.y = y + 46; p.vy = 0; p.vx *= 0.8; }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - elapsed / 1900);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.62);
        ctx.restore();
      });
      if (elapsed < 2000) window.requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    window.requestAnimationFrame(frame);
  }

  /* ---------- Header / hero ---------- */
  function renderHeader() {
    var select = $('memberSelect');
    var previous = select.value;
    clear(select);
    state.members.forEach(function (m) {
      var opt = el('option', null, m.name + ' — ' + balanceOf(state, m.id) + ' credits');
      opt.value = m.id;
      select.appendChild(opt);
    });
    select.value = state.currentMemberId || previous;
    var pill = $('balancePill');
    $('balancePillValue').textContent = String(balanceOf(state, state.currentMemberId));
    pill.classList.remove('pop');
    void pill.offsetWidth;
    pill.classList.add('pop');
  }
  function renderHero() {
    var avatars = $('heroAvatars');
    clear(avatars);
    state.members.forEach(function (m, idx) {
      var a = el('button', 'avatar' + (m.id === state.currentMemberId ? ' is-current' : ''), initials(m.name));
      a.type = 'button';
      a.style.background = m.color;
      a.title = 'View as ' + m.name;
      a.setAttribute('aria-label', 'View as ' + m.name);
      a.addEventListener('mouseenter', function () {
        Array.prototype.forEach.call(avatars.children, function (child, j) {
          if (child.classList && child.classList.contains('avatar')) {
            child.classList.toggle('lift-near', Math.abs(j - idx) === 1);
          }
        });
      });
      a.addEventListener('mouseleave', function () {
        Array.prototype.forEach.call(avatars.children, function (child) {
          if (child.classList) child.classList.remove('lift-near');
        });
      });
      a.addEventListener('click', function () { switchMember(m.id); });
      avatars.appendChild(a);
    });
    avatars.appendChild(el('span', 'hero-avatars-note', 'Tap a face to switch member'));
  }

  /* ---------- Marketplace ---------- */
  function filteredOffers() {
    var query = $('searchInput').value.trim().toLowerCase();
    var category = $('categoryFilter').value;
    var level = $('levelFilter').value;
    var sort = $('sortSelect').value;
    var list = state.offers.filter(function (offer) {
      var mentor = memberById(state, offer.mentorId);
      var matchesSearch = !query ||
        offer.title.toLowerCase().indexOf(query) !== -1 ||
        (mentor && mentor.name.toLowerCase().indexOf(query) !== -1) ||
        offer.category.toLowerCase().indexOf(query) !== -1;
      var matchesCategory = !category || offer.category === category;
      var matchesLevel = !level || offer.level === level;
      return matchesSearch && matchesCategory && matchesLevel;
    });
    list.sort(function (a, b) {
      if (sort === 'cost-asc') return a.cost - b.cost || averageRating(b) - averageRating(a);
      if (sort === 'cost-desc') return b.cost - a.cost || averageRating(b) - averageRating(a);
      if (sort === 'rating-desc') return averageRating(b) - averageRating(a) || a.cost - b.cost;
      return averageRating(b) - averageRating(a) || b.ratingCount - a.ratingCount;
    });
    return list;
  }

  function offerCard(offer, index) {
    var mentor = memberById(state, offer.mentorId);
    var open = openSlots(state, offer, now());
    var isOwn = offer.mentorId === state.currentMemberId;
    var card = el('article', 'offer-card');
    card.style.animationDelay = Math.min(index, 8) * 55 + 'ms';

    var top = el('div', 'offer-top');
    top.appendChild(el('span', 'offer-cat', offer.category));
    var cost = el('div', 'offer-cost');
    cost.appendChild(el('div', 'offer-cost-value', String(offer.cost)));
    cost.appendChild(el('div', 'offer-cost-label', offer.cost === 1 ? 'credit' : 'credits'));
    top.appendChild(cost);
    card.appendChild(top);

    card.appendChild(el('h3', null, offer.title));
    card.appendChild(el('p', 'offer-desc', offer.description));

    var meta = el('div', 'offer-meta');
    var ratingChip = el('span', 'meta-chip rating',
      offer.ratingCount > 0
        ? '★ ' + averageRating(offer).toFixed(1) + ' (' + offer.ratingCount + ' ratings)'
        : '★ New — no ratings yet');
    meta.appendChild(ratingChip);
    meta.appendChild(el('span', 'meta-chip', offer.level));
    meta.appendChild(el('span', 'meta-chip', offer.duration + ' min'));
    var openChip = el('span', 'meta-chip ' + (open.length > 0 ? 'open' : 'full'),
      open.length > 0 ? open.length + (open.length === 1 ? ' open slot' : ' open slots') : 'Fully Booked');
    meta.appendChild(openChip);
    card.appendChild(meta);

    var mentorRow = el('div', 'offer-mentor');
    var avatar = el('span', 'mentor-avatar', mentor ? initials(mentor.name) : '?');
    if (mentor) avatar.style.background = mentor.color;
    mentorRow.appendChild(avatar);
    mentorRow.appendChild(el('span', null, mentor ? mentor.name : 'Unknown mentor'));
    if (isOwn) mentorRow.appendChild(el('span', 'pill', 'Your offer'));
    card.appendChild(mentorRow);

    if (open.length > 0) {
      var next = open.slice().sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); })[0];
      var nextLine = el('p', 'offer-next');
      nextLine.appendChild(document.createTextNode('Next slot: '));
      nextLine.appendChild(el('strong', null, fmtDateTime(next.start)));
      nextLine.appendChild(document.createTextNode(' (' + relativeLabel(next.start) + ')'));
      card.appendChild(nextLine);
    } else {
      card.appendChild(el('p', 'offer-next', 'No open slots right now. A cancelled slot will reopen here.'));
    }

    var btn;
    if (open.length === 0) {
      btn = el('button', 'btn btn-fully', 'Fully Booked');
      btn.type = 'button';
      btn.addEventListener('click', function () {
        shake(card);
        toast('This offer is Fully Booked — all its time slots are taken. It cannot be booked right now.', 'error');
      });
    } else if (isOwn) {
      btn = el('button', 'btn btn-own', 'Your Offer — Cannot Book');
      btn.type = 'button';
      btn.addEventListener('click', function () {
        shake(card);
        toast('You cannot book your own offer. Switch to another demo member to book this session.', 'error');
      });
    } else {
      btn = el('button', 'btn btn-dark');
      btn.type = 'button';
      btn.appendChild(document.createTextNode('Book a Slot '));
      btn.appendChild(el('span', 'arrow', '→'));
      btn.addEventListener('click', function () { openBookingModal(offer.id); });
    }
    card.appendChild(btn);
    return card;
  }


  function renderMarketplace() {
    var list = filteredOffers();
    var grid = $('offerGrid');
    clear(grid);
    list.forEach(function (offer, i) { grid.appendChild(offerCard(offer, i)); });
    $('marketplaceEmpty').hidden = list.length > 0;
    $('resultsLine').textContent = 'Showing ' + list.length + ' of ' + state.offers.length + ' offers · viewing as ' + currentMember().name + ' (' + balanceOf(state, state.currentMemberId) + ' credits)';
    $('clearSearchBtn').hidden = $('searchInput').value.length === 0;
  }

  /* ---------- Wallet ---------- */
  function renderWallet() {
    var member = currentMember();
    var entries = state.ledger.filter(function (e) { return e.memberId === member.id; });
    var sum = ledgerSum(state, member.id);
    $('walletOwner').textContent = member.name;
    $('walletBalance').textContent = String(balanceOf(state, member.id));
    $('walletReconcile').textContent =
      STARTING_CREDITS + ' starting credits ' + (sum >= 0 ? '+ ' : '− ') + Math.abs(sum) +
      ' from ' + entries.length + (entries.length === 1 ? ' ledger entry' : ' ledger entries') +
      ' = ' + balanceOf(state, member.id) + ' credits ✓';
    $('ledgerCount').textContent = entries.length + (entries.length === 1 ? ' entry' : ' entries');
    var body = $('ledgerBody');
    clear(body);
    entries.slice().reverse().forEach(function (entry) {
      var row = el('tr');
      row.appendChild(el('td', null, fmtDate(entry.createdAt)));
      var typeCell = el('td');
      typeCell.appendChild(el('div', 'ledger-type', entry.type));
      if (entry.bookingId) typeCell.appendChild(el('div', 'ledger-sub', entry.bookingId));
      row.appendChild(typeCell);
      row.appendChild(el('td', null, entry.offerTitle || '—'));
      var amount = el('td', 'num ' + (entry.amount >= 0 ? 'amount-pos' : 'amount-neg'),
        (entry.amount > 0 ? '+' : '') + entry.amount);
      row.appendChild(amount);
      body.appendChild(row);
    });
    $('ledgerEmpty').hidden = entries.length > 0;
  }

  function exportLedgerCsv() {
    var member = currentMember();
    function csvCell(value) {
      var text = String(value === null || value === undefined ? '' : value);
      if (typeof value !== 'number' && /^[=+\-@]/.test(text)) text = "'" + text; /* spreadsheet formula-injection guard */
      return '"' + text.replace(/"/g, '""') + '"';
    }
    var lines = [['Date', 'Type', 'Booking ID', 'Session', 'Amount (credits)'].map(csvCell).join(',')];
    state.ledger.filter(function (e) { return e.memberId === member.id; }).forEach(function (e) {
      lines.push([e.createdAt, e.type, e.bookingId, e.offerTitle, e.amount].map(csvCell).join(','));
    });
    lines.push(['', 'Balance (10 starting + ledger sum)', '', '', balanceOf(state, member.id)].map(csvCell).join(','));
    var blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'skillswap-ledger-' + member.name.toLowerCase().replace(/\s+/g, '-') + '.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 500);
    toast('Ledger exported as CSV for ' + member.name + '.', 'success');
  }

  /* ---------- Sessions (learner + mentor share the card builder) ---------- */
  function sessionCard(booking, perspective) {
    var offer = offerById(state, booking.offerId);
    var mentor = memberById(state, booking.mentorId);
    var learner = memberById(state, booking.learnerId);
    var card = el('article', 'session-card');
    var main = el('div', 'session-main');
    var titleRow = el('div', 'session-title');
    titleRow.appendChild(el('span', null, booking.offerTitle));
    titleRow.appendChild(el('span', 'status-pill status-' + booking.status.toLowerCase(), booking.status));
    main.appendChild(titleRow);
    var meta = el('div', 'session-meta');
    function metaLine(label, value) {
      var line = el('div');
      line.appendChild(document.createTextNode(label + ': '));
      line.appendChild(el('strong', null, value));
      return line;
    }
    var idLine = el('div');
    idLine.appendChild(document.createTextNode('Booking ID: '));
    idLine.appendChild(el('span', 'booking-id', booking.id));
    meta.appendChild(idLine);
    meta.appendChild(metaLine(perspective === 'mentor' ? 'Learner' : 'Mentor',
      perspective === 'mentor' ? (learner ? learner.name : '—') : (mentor ? mentor.name : '—')));
    meta.appendChild(metaLine('Time', fmtDateTime(booking.start) + ' (' + relativeLabel(booking.start) + ') · ' + booking.duration + ' min'));
    meta.appendChild(metaLine('Credits', String(booking.cost)));
    if (booking.status === 'Cancelled' && booking.refund !== null) {
      meta.appendChild(metaLine('Refund given', booking.refund + (booking.refund === 1 ? ' credit' : ' credits')));
    }
    if (offer) {
      meta.appendChild(metaLine('Offer rating', offer.ratingCount > 0
        ? '★ ' + averageRating(offer).toFixed(1) + ' (' + offer.ratingCount + ' ratings)'
        : 'No ratings yet'));
    }
    main.appendChild(meta);
    card.appendChild(main);

    var actions = el('div', 'session-actions');
    if (perspective === 'learner') {
      if (booking.status === 'Booked' && now() >= Date.parse(booking.start)) {
        actions.appendChild(el('div', 'refund-note', 'Session has started and can no longer be cancelled. Waiting for the mentor to mark it completed.'));
      } else if (booking.status === 'Booked') {
        var refund = refundFor(booking, now());
        var full = Date.parse(booking.start) - now() >= FULL_REFUND_WINDOW_MS;
        actions.appendChild(el('div', 'refund-note',
          full ? 'Cancel now: full refund of ' + refund + (refund === 1 ? ' credit' : ' credits')
               : 'Cancel now: 50% refund of ' + refund + (refund === 1 ? ' credit' : ' credits') + ' (under 2 hours to start)'));
        var cancelBtn = el('button', 'btn btn-danger btn-small', 'Cancel Session');
        cancelBtn.type = 'button';
        cancelBtn.addEventListener('click', function () { openCancelModal(booking.id); });
        actions.appendChild(cancelBtn);
      } else if (booking.status === 'Completed') {
        if (booking.rating === null || booking.rating === undefined) {
          actions.appendChild(el('div', 'refund-note', 'Rate this session (once):'));
          var starRow = el('div', 'star-row');
          var stars = [];
          for (var s = 1; s <= 5; s++) {
            (function (value) {
              var star = el('button', 'star-btn', '★');
              star.type = 'button';
              star.setAttribute('aria-label', 'Rate ' + value + ' out of 5');
              star.addEventListener('mouseenter', function () {
                stars.forEach(function (st, i) { st.classList.toggle('filled', i < value); });
              });
              star.addEventListener('mouseleave', function () {
                stars.forEach(function (st) { st.classList.remove('filled'); });
              });
              star.addEventListener('click', function (e) {
                var result = rateBooking(state, booking.id, state.currentMemberId, value, now());
                if (!result.ok) { toast(result.message, 'error'); shake(card); return; }
                saveState();
                confettiBurst(e.clientX, e.clientY);
                toast('Thanks! You rated "' + booking.offerTitle + '" ' + value + '/5. Its average rating is now ★ ' + result.average.toFixed(1) + '.', 'success');
                renderAll();
              });
              stars.push(star);
              starRow.appendChild(star);
            })(s);
          }
          actions.appendChild(starRow);
        } else {
          actions.appendChild(el('div', 'rated-note', '★ You rated this ' + booking.rating + '/5'));
        }
      } else {
        actions.appendChild(el('div', 'refund-note', 'This session was cancelled and its slot reopened.'));
      }
    } else {
      if (booking.status === 'Booked') {
        var started = now() >= Date.parse(booking.start);
        actions.appendChild(el('div', 'refund-note',
          started ? 'Session has started — completing it pays you ' + booking.cost + (booking.cost === 1 ? ' credit' : ' credits') + '.'
                  : 'Starts ' + relativeLabel(booking.start) + ' — completion unlocks at the start time.'));
        var completeBtn = el('button', 'btn btn-dark btn-small', 'Mark Completed');
        completeBtn.type = 'button';
        completeBtn.addEventListener('click', function (e) {
          var result = completeBooking(state, booking.id, state.currentMemberId, now());
          if (!result.ok) { toast(result.message, 'error'); shake(card); return; }
          saveState();
          confettiBurst(e.clientX, e.clientY);
          toast('Session ' + booking.id + ' completed. +' + booking.cost + (booking.cost === 1 ? ' credit' : ' credits') + ' added to your wallet — new balance ' + result.balance + '.', 'success');
          renderAll();
        });
        actions.appendChild(completeBtn);
      } else if (booking.status === 'Completed') {
        actions.appendChild(el('div', 'rated-note', '✓ Completed — ' + booking.cost + (booking.cost === 1 ? ' credit' : ' credits') + ' earned'));
        if (booking.rating) actions.appendChild(el('div', 'refund-note', 'Learner rated it ★ ' + booking.rating + '/5'));
      } else {
        actions.appendChild(el('div', 'refund-note', 'Cancelled by the learner — it cannot be completed.'));
      }
    }
    card.appendChild(actions);
    return card;
  }

  function renderSessions() {
    var member = currentMember();
    var mine = state.bookings.filter(function (b) { return b.learnerId === member.id; });
    var booked = mine.filter(function (b) { return b.status === 'Booked'; })
      .sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); });
    var finished = mine.filter(function (b) { return b.status !== 'Booked'; })
      .sort(function (a, b) { return Date.parse(b.start) - Date.parse(a.start); });
    $('sessionsSub').textContent = 'Sessions booked by ' + member.name + '. Cancel while Booked; rate once after completion.';
    $('activeCountPill').textContent = booked.length + ' / ' + MAX_ACTIVE_BOOKINGS + ' active bookings';
    var list = $('sessionList');
    clear(list);
    booked.concat(finished).forEach(function (b) { list.appendChild(sessionCard(b, 'learner')); });
    $('sessionsEmpty').hidden = mine.length > 0;
  }

  /* ---------- Mentor desk ---------- */
  function renderMentor() {
    var member = currentMember();
    $('createAsHint').textContent = 'Publishing as ' + member.name + '. Cost must be 1–5 credits; duration 30 or 60 minutes; at least one time slot in the next 7 days.';
    var bookings = state.bookings.filter(function (b) { return b.mentorId === member.id; })
      .sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); });
    $('mentorBookingCount').textContent = bookings.length + (bookings.length === 1 ? ' booking' : ' bookings');
    var list = $('mentorBookingList');
    clear(list);
    bookings.forEach(function (b) { list.appendChild(sessionCard(b, 'mentor')); });
    $('mentorBookingsEmpty').hidden = bookings.length > 0;

    var myOffers = state.offers.filter(function (o) { return o.mentorId === member.id; });
    $('myOfferCount').textContent = myOffers.length + (myOffers.length === 1 ? ' offer' : ' offers');
    var offerList = $('myOfferList');
    clear(offerList);
    myOffers.forEach(function (offer) {
      var open = openSlots(state, offer, now()).length;
      var row = el('div', 'my-offer-row');
      var left = el('div');
      left.appendChild(el('strong', null, offer.title));
      left.appendChild(el('span', null,
        offer.category + ' · ' + offer.level + ' · ' + offer.duration + ' min · ' + offer.cost + (offer.cost === 1 ? ' credit' : ' credits') +
        ' · ★ ' + (offer.ratingCount > 0 ? averageRating(offer).toFixed(1) : 'New')));
      row.appendChild(left);
      row.appendChild(el('span', 'pill', open > 0 ? open + ' open slots' : 'Fully Booked'));
      offerList.appendChild(row);
    });
    $('myOffersEmpty').hidden = myOffers.length > 0;

    var board = $('leaderboard');
    clear(board);
    state.members.map(function (m) {
      return {
        member: m,
        completed: state.bookings.filter(function (b) { return b.mentorId === m.id && b.status === 'Completed'; }).length
      };
    }).sort(function (a, b) { return b.completed - a.completed || a.member.name.localeCompare(b.member.name); })
      .forEach(function (row, i) {
        var li = el('li');
        var left = el('span');
        left.appendChild(el('span', 'rank', '#' + (i + 1)));
        left.appendChild(document.createTextNode(row.member.name));
        li.appendChild(left);
        li.appendChild(el('span', 'count', row.completed + (row.completed === 1 ? ' completed session' : ' completed sessions')));
        board.appendChild(li);
      });
    renderDraftSlots();
  }

  function renderDraftSlots() {
    var row = $('draftSlotRow');
    clear(row);
    if (draftSlots.length === 0) {
      row.appendChild(el('span', 'hint', 'No slots added yet.'));
      return;
    }
    draftSlots.forEach(function (iso, index) {
      var chip = el('span', 'slot-chip');
      chip.appendChild(document.createTextNode(fmtDateTime(iso)));
      var remove = el('button', null, '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove slot ' + fmtDateTime(iso));
      remove.addEventListener('click', function () {
        draftSlots.splice(index, 1);
        renderDraftSlots();
      });
      chip.appendChild(remove);
      row.appendChild(chip);
    });
  }

  function showCreateError(message) {
    var box = $('createOfferError');
    box.textContent = message;
    box.hidden = !message;
    if (message) shake($('createOfferForm'));
  }

  /* ---------- Modal ---------- */
  var modalOpener = null;
  function setPageInert(on) {
    Array.prototype.forEach.call(document.querySelectorAll('.topbar, main, .footer'), function (n) { n.inert = on; });
  }
  function openModal() {
    if ($('modalBackdrop').hidden) modalOpener = document.activeElement;
    $('modalBackdrop').hidden = false;
    setPageInert(true);
    $('modalCloseBtn').focus();
  }
  function closeModal() {
    $('modalBackdrop').hidden = true;
    setPageInert(false);
    if (modalOpener && modalOpener.isConnected) modalOpener.focus();
    modalState = { offerId: null, slotId: null };
  }
  function modalError(message) {
    var box = $('modalError');
    if (!box) return;
    box.textContent = message;
    box.hidden = !message;
    if (message) shake($('modalCard'));
  }

  function openBookingModal(offerId) {
    var offer = offerById(state, offerId);
    if (!offer) return;
    var mentor = memberById(state, offer.mentorId);
    modalState = { offerId: offerId, slotId: null };
    var content = $('modalContent');
    clear(content);
    content.appendChild(el('p', 'card-kicker', 'Book a session'));
    var title = el('h2', null, offer.title);
    title.id = 'modalTitle';
    content.appendChild(title);
    content.appendChild(el('p', 'modal-sub',
      (mentor ? mentor.name : 'Mentor') + ' · ' + offer.duration + ' min · ' +
      offer.cost + (offer.cost === 1 ? ' credit' : ' credits') + ' · Balance: ' +
      balanceOf(state, state.currentMemberId)));
    var error = el('p', 'modal-error');
    error.id = 'modalError';
    error.hidden = true;
    error.setAttribute('role', 'alert');
    content.appendChild(error);
    var slotList = el('div', 'slot-list');
    offer.slots.slice().sort(function (a, b) { return Date.parse(a.start) - Date.parse(b.start); }).forEach(function (slot) {
      var past = Date.parse(slot.start) <= now();
      var taken = isSlotTaken(state, slot.id);
      var btn = el('button', 'slot-option' + (past ? ' is-past' : taken ? ' is-taken' : ''));
      btn.type = 'button';
      btn.appendChild(el('span', null, fmtDateTime(slot.start)));
      btn.appendChild(el('span', 'slot-tag' + (past ? ' past' : taken ? ' taken' : ''),
        past ? 'Past' : taken ? 'Taken' : 'Available'));
      btn.addEventListener('click', function () {
        if (past) { modalError('This time slot is in the past. Please choose a future slot.'); return; }
        if (taken) { modalError('Slot unavailable — another learner has already booked this time slot. Please choose a different slot.'); return; }
        modalState.slotId = slot.id;
        modalError('');
        Array.prototype.forEach.call(slotList.children, function (child) { child.classList.remove('is-selected'); });
        btn.classList.add('is-selected');
      });
      slotList.appendChild(btn);
    });
    content.appendChild(slotList);
    var actions = el('div', 'modal-actions');
    var cancel = el('button', 'btn btn-light', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', closeModal);
    var confirm = el('button', 'btn btn-dark', 'Confirm · ' + offer.cost + (offer.cost === 1 ? ' credit' : ' credits'));
    confirm.type = 'button';
    confirm.addEventListener('click', function (e) {
      if (!modalState.slotId) { modalError('Please choose an available time slot first.'); return; }
      var result = bookSession(state, state.currentMemberId, modalState.offerId, modalState.slotId, now());
      if (!result.ok) { modalError(result.message); return; }
      saveState();
      showBookingSuccess(result.booking, result.balance, e);
      renderAll();
    });
    actions.appendChild(cancel);
    actions.appendChild(confirm);
    content.appendChild(actions);
    openModal();
  }

  function successCheck() {
    var wrap = el('div', 'success-check');
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '38');
    svg.setAttribute('height', '38');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 12.5l5 5L20 6.5');
    svg.appendChild(path);
    wrap.appendChild(svg);
    return wrap;
  }

  function showBookingSuccess(booking, balance, event) {
    var mentor = memberById(state, booking.mentorId);
    var content = $('modalContent');
    clear(content);
    var center = el('div', 'success-center');
    center.appendChild(successCheck());
    var title = el('h2', null, 'Booking confirmed');
    title.id = 'modalTitle';
    center.appendChild(title);
    var box = el('div', 'confirm-box');
    function line(label, value) {
      var row = el('div');
      row.appendChild(document.createTextNode(label + ': '));
      row.appendChild(el('strong', null, value));
      return row;
    }
    box.appendChild(line('Booking ID', booking.id));
    box.appendChild(line('Skill', booking.offerTitle));
    box.appendChild(line('Mentor', mentor ? mentor.name : '—'));
    box.appendChild(line('Time', fmtDateTime(booking.start) + ' · ' + booking.duration + ' min'));
    box.appendChild(line('New balance', balance + ' credits'));
    center.appendChild(box);
    var actions = el('div', 'modal-actions');
    var view = el('button', 'btn btn-dark', 'View My Sessions');
    view.type = 'button';
    view.addEventListener('click', function () { closeModal(); switchTab('sessions'); });
    var done = el('button', 'btn btn-light', 'Done');
    done.type = 'button';
    done.addEventListener('click', closeModal);
    actions.appendChild(view);
    actions.appendChild(done);
    center.appendChild(actions);
    content.appendChild(center);
    openModal();
    if (event) confettiBurst(event.clientX, event.clientY);
  }

  function openCancelModal(bookingId) {
    var booking = bookingById(state, bookingId);
    if (!booking) return;
    var refund = refundFor(booking, now());
    var full = Date.parse(booking.start) - now() >= FULL_REFUND_WINDOW_MS;
    var content = $('modalContent');
    clear(content);
    content.appendChild(el('p', 'card-kicker', 'Cancel session'));
    var title = el('h2', null, booking.offerTitle);
    title.id = 'modalTitle';
    content.appendChild(title);
    content.appendChild(el('p', 'modal-sub',
      fmtDateTime(booking.start) + ' · Booking ' + booking.id + ' · paid ' + booking.cost +
      (booking.cost === 1 ? ' credit' : ' credits') + '.'));
    var box = el('div', 'confirm-box');
    box.appendChild(el('div', null, full
      ? 'You are cancelling at least 2 hours before the start, so you get a full refund of ' + refund + (refund === 1 ? ' credit.' : ' credits.')
      : 'You are cancelling less than 2 hours before the start, so the refund is 50% rounded down: ' + refund + (refund === 1 ? ' credit.' : ' credits.')));
    box.appendChild(el('div', null, 'The time slot will reopen for other learners.'));
    content.appendChild(box);
    var actions = el('div', 'modal-actions');
    var keep = el('button', 'btn btn-light', 'Keep Session');
    keep.type = 'button';
    keep.addEventListener('click', closeModal);
    var confirm = el('button', 'btn btn-danger', 'Yes, Cancel · refund ' + refund);
    confirm.type = 'button';
    confirm.addEventListener('click', function () {
      var result = cancelBooking(state, bookingId, state.currentMemberId, now());
      if (!result.ok) { closeModal(); toast(result.message, 'error'); renderAll(); return; }
      saveState();
      closeModal();
      toast('Session ' + booking.id + ' cancelled. Refund of ' + result.refund + (result.refund === 1 ? ' credit' : ' credits') + ' added — new balance ' + result.balance + '. The slot is open again.', 'success');
      renderAll();
    });
    actions.appendChild(keep);
    actions.appendChild(confirm);
    content.appendChild(actions);
    openModal();
  }

  /* ---------- Tabs / member switching ---------- */
  function switchTab(tab) {
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (btn) {
      var active = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['marketplace', 'wallet', 'sessions', 'mentor'].forEach(function (name) {
      var panel = $('panel-' + name);
      var active = name === tab;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
      if (active) {
        panel.style.animation = 'none';
        void panel.offsetWidth;
        panel.style.animation = '';
      }
    });
  }
  function switchMember(memberId) {
    if (!memberById(state, memberId)) return;
    if (memberId !== state.currentMemberId) {
      $('createOfferForm').reset();
      draftSlots = [];
      showCreateError('');
    }
    state.currentMemberId = memberId;
    saveState();
    renderAll();
    glassToast(currentMember());
  }
  function renderAll() {
    renderHeader();
    renderHero();
    renderMarketplace();
    renderWallet();
    renderSessions();
    renderMentor();
  }

  /* ---------- Wire up controls ---------- */
  function init() {
    var categoryFilter = $('categoryFilter');
    var allOpt = el('option', null, 'All categories');
    allOpt.value = '';
    categoryFilter.appendChild(allOpt);
    var offerCategory = $('offerCategory');
    var selectOpt = el('option', null, 'Select category');
    selectOpt.value = '';
    offerCategory.appendChild(selectOpt);
    CATEGORIES.forEach(function (cat) {
      var a = el('option', null, cat); a.value = cat; categoryFilter.appendChild(a);
      var b = el('option', null, cat); b.value = cat; offerCategory.appendChild(b);
    });

    $('memberSelect').addEventListener('change', function (e) { switchMember(e.target.value); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-tab')); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-goto]'), function (btn) {
      btn.addEventListener('click', function () { switchTab(btn.getAttribute('data-goto')); });
    });
    ['searchInput', 'categoryFilter', 'levelFilter', 'sortSelect'].forEach(function (id) {
      $(id).addEventListener('input', renderMarketplace);
    });
    $('clearSearchBtn').addEventListener('click', function () {
      var input = $('searchInput');
      input.style.transition = 'opacity .18s, filter .18s';
      input.style.opacity = '0.25';
      input.style.filter = 'blur(3px)';
      window.setTimeout(function () {
        input.value = '';
        input.style.opacity = '';
        input.style.filter = '';
        renderMarketplace();
        input.focus();
      }, reducedMotion ? 0 : 180);
    });
    $('clearFiltersBtn').addEventListener('click', function () {
      $('searchInput').value = '';
      $('categoryFilter').value = '';
      $('levelFilter').value = '';
      $('sortSelect').value = 'rating-desc';
      renderMarketplace();
    });
    $('exportCsvBtn').addEventListener('click', exportLedgerCsv);

    $('addSlotBtn').addEventListener('click', function () {
      var input = $('slotInput');
      var value = input.value;
      if (!value) { showCreateError('Choose a date and time, then press Add slot.'); return; }
      var ms = Date.parse(value);
      if (!isFinite(ms)) { showCreateError('That date and time is not valid.'); return; }
      if (ms <= now()) { showCreateError('Time slots must be in the future. Please pick a later time.'); return; }
      if (ms > now() + SLOT_WINDOW_MS) { showCreateError('Time slots must be within the next 7 days.'); return; }
      var iso = new Date(ms).toISOString();
      if (draftSlots.indexOf(iso) !== -1) { showCreateError('That exact time slot is already added.'); return; }
      if (draftSlots.length >= 10) { showCreateError('Please add at most 10 time slots.'); return; }
      draftSlots.push(iso);
      draftSlots.sort();
      input.value = '';
      showCreateError('');
      renderDraftSlots();
    });

    $('createOfferForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var result = createOffer(state, state.currentMemberId, {
        title: $('offerTitle').value,
        description: $('offerDescription').value,
        category: $('offerCategory').value,
        level: $('offerLevel').value,
        duration: $('offerDuration').value,
        cost: $('offerCost').value,
        slots: draftSlots.slice()
      }, now());
      if (!result.ok) { showCreateError(result.message); return; }
      saveState();
      draftSlots = [];
      e.target.reset();
      showCreateError('');
      confettiBurst(e.clientX || window.innerWidth / 2, e.clientY || 220);
      toast('Offer published: "' + result.offer.title + '" with ' + result.offer.slots.length + (result.offer.slots.length === 1 ? ' slot' : ' slots') + '. Other members can book it from the Marketplace.', 'success');
      renderAll();
    });

    $('resetBtn').addEventListener('click', function () {
      var btn = $('resetBtn');
      if (!resetArmed) {
        resetArmed = true;
        btn.textContent = 'Confirm reset?';
        btn.classList.add('btn-danger');
        window.setTimeout(function () {
          resetArmed = false;
          btn.textContent = 'Reset demo';
          btn.classList.remove('btn-danger');
        }, 4000);
        return;
      }
      resetArmed = false;
      btn.textContent = 'Reset demo';
      btn.classList.remove('btn-danger');
      state = seedState(now());
      draftSlots = [];
      saveState();
      $('searchInput').value = '';
      $('categoryFilter').value = '';
      $('levelFilter').value = '';
      $('sortSelect').value = 'rating-desc';
      switchTab('marketplace');
      renderAll();
      toast('Demo reset — fresh members, 10 credits each, and new time slots for the next 7 days.', 'success');
    });

    $('modalCloseBtn').addEventListener('click', closeModal);
    $('modalBackdrop').addEventListener('click', function (e) {
      if (e.target === $('modalBackdrop')) closeModal();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('modalBackdrop').hidden) closeModal();
    });

    renderAll();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
}
