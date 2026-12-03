# Changelog

The version shows on the sign-in screen, at the bottom of Profile, in the
organisation app's menu, and on the Digital ID scan page. It is set in
`src/version.js`.

## v0.1.2 – 3 December 2026
- **Simpler bottom bar:** Home, the + button, and Me (was five buttons).
- **Home** has a Status / Digital ID switch at the top, and a "My
  qualifications" card that opens the full list.
- **The + button** opens an "Add" menu. It holds "Add a qualification" for now,
  and new actions go in `PLUS_ACTIONS` in `public/app.js`.
- Profile is now called **Me**.

## v0.1.1 – 3 December 2026
- **Data notice:** a one-time popup, "Your passport, your data", that everyone
  must agree to before uploading or accepting an invitation. The agreement and
  its version are recorded. Changing `DATA_NOTICE_VERSION` asks everyone again.
- **Privacy Policy** at `/privacy.html` (version 1, draft for legal review),
  including the automated-decision disclosure required from 10 December 2026.
  Linked from sign-in, the popup, the submit screen and Profile.
- **Reminders:** the submit screen says who reviews and sees a qualification,
  and that submitting means agreeing to the Privacy Policy ("Agree and submit").
  Accepting an invitation now confirms what will be shared. Profile has a
  "Your data" section.

## v0.1 – 3 December 2026
First version online.
- **SportsVIA Passport (staff app):** free sign-up with email sign-in links
  (shown on screen in test mode), personal passport, add qualifications with
  photo previews, quick picks and category filters, qualification history and
  evidence, renewals, installable on a phone's home screen.
- **Your details:** edit your name and mobile number. Organisations you're
  linked to can see your mobile.
- **Digital ID:** live QR code that changes every minute, with a moving colour
  pattern and holographic frame so a live code is easy to tell from a
  screenshot; tap for full screen. Scanning shows status per organisation and
  role.
- **Organisations:** invite by email, the person accepts, roles assigned by the
  organisation, organisation approval plus SportsVIA verification before a
  tick, 7-year retention of reviewed records after someone leaves.
- **Organisation app:** Reports (PDF summary plus copies of evidence).
- **SportsVIA verifier:** verification queue; give people access to
  organisation accounts.
- GSA's 34 positions and 61 qualifications loaded.
