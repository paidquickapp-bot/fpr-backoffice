# Free Property Review — Back Office

One place to find, check, pick, sign and send 5 offers a week.

## What it does
- **Three colored piles:** green "Ready to make an offer", yellow "Needs a check first", red "Skip".
- **Each house shows three numbers:** asking price, most we'll pay (65% of value after fixing minus repairs, never above asking), and value after fixing.
- **Checklist with green checks:** still for sale on realtor.com, price works (100% Cogo-financed), allowed address (residency check plus your JSO/probation verification), solid comps, and offer sent.
- **This week:** pick up to 5. For each house, build the contract (fill sheet plus dotloop), attach the Cogo proof of funds with one click, sign, then press Send. The agent gets an email with the signed contract and the proof of funds.
- **Follow-ups:** sent automatically on business day 3 and day 10. They stop when the house is marked Countered, Under contract or Dead.
- **Cogo limits:** shows houses under contract out of 4, and the refinance at 6 months (75% of value after fixing, plus cash back).
- **Add houses:** import a CSV from the Offer Tracker or a realMLS export, or add one house at a time.
- Comes loaded with the 10 houses from the November 29 realMLS search.

## Signing inside the back office (no dotloop needed to send)
- **Settings → Your signature:** sign once with your finger or mouse.
- **Offer papers:** the AS IS contract (ASIS-7x, from your dotloop) and your co-broker agreement come preloaded, with every box already placed. "Set up boxes" lets you move them or add more, such as checkboxes copied from the 277 E 46th St contract.
- **On each house:** press Build the papers, then Review & sign, then Send. The agent gets the signed contract, the co-broker agreement (2.5% by default) and the Cogo proof of funds.
- **When the seller signs:** upload the contract signed by both sides. The house moves to Under contract, and the last step is putting it in dotloop for the broker.
- Every signature is logged with the time, IP address, device and file fingerprints (see "Signing record" on the house page).

## Run it on your computer
```
npm install
SETUP_CODE=pick-a-code npm start     # open http://localhost:3000, enter the code, choose a password
npm test                             # end-to-end check
```

## Put it online (Render)
1. Push this folder to a private GitHub repo, for example `fpr-backoffice`.
2. On Render: **New → Web Service →** pick the repo. Choose **Docker**, then the Starter plan.
3. Add a **Disk**: mount path `/data`, 1 GB.
4. Add the environment variables from `.env.example`:
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD`
   - `SESSION_SECRET` (a long random string)
   - `NODE_ENV=production`
5. **Email:** in Resend, verify freepropertyreview.com, then add `RESEND_API_KEY`. Until then, emails are only recorded on each house ("test mode").
6. Optional: point `office.freepropertyreview.com` at the Render service.

## Coming next
- A per-house Cogo proof-of-funds letter pulled from the Cogo portal.
- An automatic realMLS feed (Spark API) and automatic residency and comps runs.

## Website, seller leads and Chad (added Dec 2026)
This app now also runs **freepropertyreview.com**, so REI Reply can be turned off.

- **Website:** every page from the old site (home, About William, the free guide, 16 problem pages, 23 blog posts, privacy and terms) with the same look. Visits to `freepropertyreview.com` or `www` show the site; the back-office address keeps showing the back office. Preview it from the back office with `/?site=1` (`/?site=0` to go back).
- **Property Problem Solver:** the same 6 steps, the options report, the contact form with text consent, then the seller can book a call on the spot.
- **Leads:** every form, guide request, chat, text and call becomes a lead with the full conversation, where they came from (`?utm_source=tiktok` etc.), stage, notes, to-dos and booked calls. One click sends a lead to the offer system.
- **Chad (AI answering):** answers the website chat, texts and phone calls 24/7, books calls into your open hours, texts William alerts, and follows up with quiet leads. Settings, a test box and the Twilio webhook addresses are under **Chad (AI)**.
- **Blog:** write new posts under **Blog**.

Extra settings on Render: `ANTHROPIC_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` (see `.env.example`).
Switching the domain: in Render → Settings → Custom Domains add `freepropertyreview.com` and `www.freepropertyreview.com`, then change the DNS records at your domain company to what Render shows.
