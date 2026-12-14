# SkillSwap

**Roll Number: 2601070017**
Ankit Kaushik Sharma, PW Institute of Innovation, Lucknow

**Live link:** https://skill-swap-eta-teal.vercel.app/

SkillSwap is a peer skill exchange platform. Students list skills they can
teach, book sessions with each other, and pay in time credits instead of money.

## Features

- **Marketplace** – 15 skill offers with search, category/level filters and
  sorting by rating or credit cost. Fully booked offers cannot be booked.
- **Credit Wallet** – every member starts with 10 credits. Every booking,
  refund and earning is recorded in a ledger. The balance is always
  10 + the sum of the ledger.
- **Session Booking** – slots in the next 7 days. Booking is blocked for your
  own offer, a taken or past slot, insufficient credits, 3 active bookings,
  or a time clash.
- **My Sessions** – cancel before the session starts: full refund at least
  2 hours before, 50% refund (rounded down) after that. Rate a completed
  session once, 1 to 5 stars.
- **Mentor Desk** – create a new offer, see bookings on your offers, and mark
  a session completed after its start time to receive the credits.

Demo members can be switched from the dropdown or the faces on the landing
page. Data is saved in the browser (localStorage), so it survives a refresh.
Use **Reset demo** to restore the starting data.

## How to run

Open `index.html` in a browser, or serve the folder with any static server.
No build step and no backend are needed.

Run the rule checks with:

```
node test.js
```

## AI tools used

Muse and Claude were used to build and review this project.

## Known issues

- Data is stored per browser and is not shared between devices.
- Demo time slots expire after a few days; use Reset demo.
- A started session cannot be cancelled, so credits stay held until the mentor
  completes it.
- The unrefunded half of a late cancellation is not paid to the mentor.
