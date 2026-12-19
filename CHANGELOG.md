# Changelog

The version shows on the sign-in screen, at the bottom of Profile, in the
organisation app's menu, and on the Digital ID scan page. It is set in
`src/version.js`.

## 0.90.0 — 2026-12-19
- **South Australia: not compliant until verified.** An SA check only counts once the organisation has uploaded the Certificate of Interrogation and SportsVIA has verified it (SA's rule: verify before they start; sighting the outcome email isn't enough). Until then the requirement shows why: "not verified yet: upload their Certificate of Interrogation", "certificate uploaded · SportsVIA is checking it", or "SportsVIA couldn't accept the certificate". Staff see "Waiting for [organisation] to verify your check. Don't start until they have."
- **"Can't work with children yet" banner** on a person's page whenever a role needs a Working with Children Check that isn't done for that state, with the reason for each state.
- **Screening SA organisation portal set-up**: organisations with SA roles get a To do item to register with the Screening Unit and set up their organisation portal (once), with Register and Mark done (date and optional organisation ID); shown under Steps already done with Undo (migration 0068).
- **"What's the Screening SA portal?"** beside South Australia in the national dashboard: what the portal is, what South Australia asks of organisations, how SportsVIA fits in, and links to the portal, registration and sa.gov.au.
- **Queensland exemption cards (E)**: a Blue Card type for registered teachers and police officers, accepted for paid and volunteer work, read from the E on the card, and still needing to be linked. Removed "I hold a Queensland exemption card" from staff exemption requests (it's added as a Blue Card instead).
- Reports & data: the Evidence pack no longer appears twice (the shortcut card is gone; the builder stays).
- **Record a notice or WWCC cancellation, for any state.** The button is on the Working with Children page whenever you have people in Working with Children roles. Its list of names is searchable (name, role or state) and shows each person once per state. A notice makes only that state's check stop counting; Queensland Blue Card notices work as before. Suspended or cancelled checks from every state show in red at the top, and in Notice history (migration 0069).

## 0.89.0 — 2026-12-19
- **Every download of people's data asks for CONFIRM** and warns that downloads are tracked: spreadsheets, Download all data, the compliance report, evidence packs, the inspection and checklist log, the document audit, Working with Children registers, the ACT staff list, form report PDFs, the structure chart and invite links. ("SportsVIA records who downloaded what, and when, for your organisation's privacy records.")
- **Downloaded spreadsheets start with a note**: who downloaded it (name and email), when (Brisbane time) and for which organisation, and that SportsVIA can't control or protect the data once it's downloaded. On members and expiry spreadsheets, Working with Children registers, the ACT staff list, the spreadsheets in Download all data, and invite links.
- The structure chart download and the invite-links spreadsheet are now recorded like every other download (new `/download-log`).

## 0.88.1 — 2026-12-19
- **Position descriptions**: the upload is a SportsVIA-style **Upload PDF** / **Replace PDF** button showing the chosen file's name, with a checkbox **Staff must confirm they've read and agree to it** (on by default; can be changed later without re-uploading). Staff are asked to "read and agree" in their passport: *I've read and agree to my position description*.
- **Document audit PDF**: a **Position descriptions** section lists each role, its position description (file, version, updated), whether agreement is required, and how many people in the role have read and agreed. The main table shows which role a position description is for.
- **Control Centre two-step screen on phones**: the box sits at the top and fits above the keyboard, so the code boxes and buttons aren't covered.

## 0.88.0 — 2026-12-19
- **SportsVIA checks South Australian certificates.** When an organisation uploads a Certificate of Interrogation, the step shows **With SportsVIA** (not done yet, not on their to-do count) until SportsVIA verifies it. New Control Centre page **Checking › SA certificates**: name, date of birth, SRN, type and expiry beside the certificate, then **Verify** or **Not accepted** (reason required). Not accepted puts the step back on the organisation's To do with the reason, and tells their admins. Verified steps show "checked by SportsVIA". Certificates already uploaded go to SportsVIA to check (migration 0067). Demo: Zoe's certificate is waiting; Ethan's and Ruby's are verified.
- **Overdue checklist notifications** open the Checklists page (not Inspections) and say "Overdue: Opening checklist" rather than "Opening checklist check".
- **Passport loading screen** follows light mode, and has a small loading wheel.
- **Faster first load**: the font no longer holds up the first paint on the passport, portal, Control Centre, sign-up and website (pages draw straight away, the font swaps in when it arrives).
- **Control Centre two-step screen** follows light mode.

## 0.87.1 — 2026-12-19
- Control Centre › System: the demo panel and reset message now say 22 people (Queensland and South Australia, plus a form and a checklist).

## 0.87.0 — 2026-12-19
- **Demo: South Australia.** Reset demo now adds **Glenelg pool (SA)** with seven people at each stage of SA's process: SRN waiting for your approval (Priya), SRN waiting on SportsVIA (Marcus), approved but certificate not uploaded (Sam), certificate uploaded but interest overdue (Zoe), all done (Ethan), a tertiary student check all done (Ruby), and a volunteer starting in 3 days with no check (Lucy). Done certificates open an example **Certificate of Interrogation** PDF marked as an illustration.
- **Demo: a form and a checklist.** An **Incident report** form with two reports at the SA pool (one closed with a manager's review, one high priority in progress), and a daily **Opening checklist** (one task per screen) for swim teachers and lifeguards with four days of history, one with a problem that was sorted.
- Computers no longer show a "Show all" button under lists that are already showing in full.

## 0.86.1 — 2026-12-19
- Passport: choosing a qualification (or Working with Children) from the Add list now opens its details page at the top, not scrolled down to where you were in the list.
- Portal Members on phones: **Working with Children** is a full-width button on its own row under the invite buttons.
- Person and former-member pages: when someone never gave a name, their email shows as a smaller heading that wraps instead of running off the screen, and isn't repeated underneath.

## 0.86.0 — 2026-12-19
- **Working with Children on phones**: the national dashboard becomes a card per state with tappable chips (e.g. "3 pending", "1 not met", "1 expire ≤30 days") instead of the wide table, so the page no longer stretches sideways; tiles fit in three columns; long lists (Starting without a check, To do) show four with **Show all**; step buttons sit under each step with shorter labels (Open portal, Record a notice).
- **What's the Blue Card portal?** now sits beside Queensland in the national dashboard (desktop and phone) instead of the page header.
- **Setting up a role asks two questions**: *Is this a paid or volunteer role?* and *Does this role involve working with children?* From the answers it suggests the right **Working with Children Check (paid work or volunteers)** with an **Add it** button, warns when the check doesn't match (e.g. a volunteer check on a paid role) with a **Switch** button, and asks before saving a children's role with no check. A note explains the one requirement works in every state: each person needs the check for the state of the place they hold the role at. Answers are saved on the role (migration 0066).
- **Position descriptions (Plus)**: upload a PDF position description on a role. Everyone holding the role gets it in their passport under **Your position descriptions** for as long as they hold it, and is asked to read it; replacing the PDF asks them to read the new version. PDF only. It also lists under Documents as a Position description. Locked roles show "Part of Plus".

## 0.85.1 — 2026-12-19
- **Queensland blue cards are part of the one Working with Children page** (no separate Blue Cards page or tabs). Linking someone in the Blue Card Organisation Portal is now a state step in the same **To do** list as Victoria's WWC Connect, Tasmania's registration and South Australia's register an interest, and delinking leavers sits there too. Suspended or cancelled blue cards show in red at the top; **Record a blue card notice** is in the page header (and beside each linked person under Steps already done); linked people and notice history are under Steps already done. Old Blue Cards links and notifications open this page.

## 0.85.0 — 2026-12-19
- **Passport: Working with Children Checks screen** (`#/mywwcc`): one card per state with days left, what's still needed, that state's renewal window and link, personal deadlines (Victoria: add your organisation within 21 days of starting) and a **Before your first shift** checklist for new or upcoming roles. The home screen card links to it.
- **Renewal reminders on each state's timing**: one extra email when the renewal window opens (QLD 16 weeks, WA and TAS 90 days, NT 60 days) with the state's renewal page, on top of the usual 30/7/3/0-day reminders.
- **National dashboard** on the portal's Working with Children page: per state and place, people, compliant, expiring in 30/60/90 days, pending, not met and exempt. Tap any number to see who.
- **Starting without a check**: people who start in the next 14 days, or started in the last 14, whose check isn't met or approved for that state are flagged on the Working with Children page and under Overview › Requires attention.
- **Re-checks**: Victoria and Tasmania status checks come due again after 12 months, and South Australia's Certificate of Interrogation after 5 years.
- **Leaving**: Queensland asks you to delink someone in the Blue Card Organisation Portal when they leave while still linked; marking it done ends the link. A former member's page shows their state leaving steps.
- **Registers**: download a per-state Working with Children register (number, type, expiry, decision and who made it, state steps done, exemptions). Victoria's leads with the first 8 characters of the card number and the surname for the status checker's bulk check.
- **Your obligations**: a panel listing what each state you operate in asks of organisations, with a link to its guidance.

## 0.84.0 — 2026-12-19
- **Victoria**: the passport asks for the **Card no.** (top right, like 234567A-01; an application number is accepted while applying) and the **Type** on the card: EMPLOYEE or VOLUNTEER (read automatically where possible); Volunteer is refused for paid roles. It reminds staff to add their organisation in Service Victoria within 21 days of starting. Starting on a lodged application being assessed is allowed (receipt attached). Organisations get a new first step, **Check their status on the status checker, and that they've added your organisation** (before they start; seeing the card isn't enough), before the existing WWC Connect step. Approval cards link to the status checker. Migration 0065.

## 0.83.0 — 2026-12-19
- **Tasmania RWVP**: the passport asks for the **Registration No.** (digits, leading zero kept, e.g. 060623279) and the **class** printed along the bottom of the card: EMPLOYEE/VOLUNTEER or VOLUNTEERING (read automatically where possible); Volunteering is refused for paid roles. The pending option explains the conditions (named employer, supervised by an RWVP holder at all times). Organisations get a new first step, **Check their registration with the RWVP checking tool or Employer Portal** before they start (the card itself isn't proof), then add and remove themselves on the Employer Portal within 10 working days. Approval cards link to the checking tool. Migration 0064.
- **South Australia**: no card, so the passport asks for the **Screening Reference Number (SRN)** (8 digits, stored as "SRN 1162-5472"), the outcome email as evidence, the date it was issued (expiry worked out at 5 years) and the **Applicant type**: Employee, Volunteer or **Tertiary student** (counts for paid work until it expires); a volunteer check is refused for paid roles. Automatic reading picks up the SRN and applicant type. Organisations get two SA steps on the Working with Children page: **Verify in the Screening SA organisation portal and upload the Certificate of Interrogation** (before they start; the upload is required and viewable later) and **Register an interest** (within 7 days). Approval cards explain that sighting the outcome email isn't enough and link to the organisation portal. Migration 0063.
- **Ask for a Working with Children exemption in the passport**: Working with Children requirements have an **Exempt?** link to a page listing that state's exemptions (`public/wwccexempt.js`): e.g. QLD exemption card (number + photo required), VIC VIT-registered teacher, parent volunteers, interstate visitors, WA students on placement. Age-based ones are hidden for people too old (from their date of birth) and flagged "Likely" for those young enough; volunteer-only ones are hidden for paid roles. The request (details, number, proof, end date) goes to each organisation where they have a role in that state; admins are told (bell, Requires attention) and approve or decline it (reason required) under **Exemption requests** on the Working with Children page. Approving adds it to the exemptions register, so the requirement shows as exempt. Staff see "Exemption requested · waiting for…", can withdraw, and are told the decision. Migration 0062.
- **Working in more than one state** (passport): when someone's roles are in two or more states and a check is still missing, the home screen shows **You need a check for each state**, one line per state (Queensland: Blue Card, Victoria: Working with Children Check…) with Added / Still needed, the roles it's for, and an Add button. Add buttons for a Working with Children requirement now open the state picker with the role's state first and marked **Needed for your role**, other states below.

## 0.82.0 — 2026-12-19
- **NT Ochre Card**: the passport asks for the **Notice number** printed on the card (digits only, e.g. 133429) and says "Attach your Ochre Card". It explains you can't start just because you've applied; the "starting before my card arrives" option now means a SAFE NT short-term exemption your organisation applied for, with the SAFE NT receipt attached. Portal approval cards have **Check validity on Territory Services** (service.nt.gov.au: name and notice number or date of birth). New Working with Children step for NT roles: **Check their Ochre Card is valid** before they start (skipped while an exemption is recorded), and a new exemption reason **NT short-term exemption from SAFE NT**. Pending notes now say what was pending in each state (NSW APP number, ACT, NT). Migration 0060.

- **WA WWC Card**: the passport asks for the **Notice number** printed on the card (digits, e.g. 123 456) and says "Attach your WWC Card"; the pending option means the application receipt (which lets most people start while it's assessed). New WA exemption reasons in the register: unpaid student under 18 on a course placement, short-term visitor (first 2 weeks after arriving, 2 weeks a year at most), one-off national event or tour. Migration 0061.
- **Every Australian territory** as a place or organisation address: Christmas Island and Cocos (Keeling) Islands (use WA's Working with Children Check, which WA's Act covers), Jervis Bay Territory (uses the ACT's WWVP: Claude's understanding, to confirm) and Norfolk Island (no scheme applies, so the Working with Children requirement shows as not required there; other requirements still apply). Postcodes 6798, 6799 and 2899 fill these in. Also on the trial sign-up.

## 0.81.0 — 2026-12-19
- **Who approved it**: organisation side only, never in the person's passport. Member pages show "Approved by **Caitlin Weldon** on 12/12/2026" under each qualification (or "Not approved by…"); Blue Cards shows who marked a card as linked; former members' pages say who approved; the qualification report / evidence pack has an **Approved by** column (name and date) and names the approver on each evidence page; Download all data's Qualifications.csv adds Decided by / Decided on. Nothing new is stored (decisions already recorded who and when). Someone whose account has closed shows as "a former admin".
- **NSW Working with Children Check is digital** (no card): the passport says **Attach your check**, **Check number** (e.g. WWC0123456E; must start WWC, or APP while applying), **Choose a screenshot**, and **Type of clearance**: *Valid for paid and unpaid work* (number ends in E) or *Unpaid work only* (ends in V), filled in from the number's last letter. An unpaid-only check is refused for paid work (upgrade with Service NSW or add as a volunteer check); a chosen type that contradicts the letter is refused; APP numbers need no type yet. Automatic reading picks up the clearance line. Portal approval cards show the clearance and a **Verify on the OCG employer site** button (wwccemployer.ocg.nsw.gov.au/Login), also on Working with Children. Migration 0057 rewrites the NSW evidence and note text. Stored in the same card_type column as QLD P/V.
- **ACT Working with Vulnerable People (WWVP)**: the passport asks for the **Registration number** (the number under "Registration No." on the card, digits only, e.g. 75776552; required) and says "Attach your WWVP card". Portal approval cards have **Email Access Canberra to check it** (opens an email to wwvp@act.gov.au with name, date of birth, registration number and expiry filled in) and remind admins to check the registration type and conditions suit the role. New Working with Children step for ACT roles: **Confirm their WWVP registration with Access Canberra** before they start. The ACT staff list says to email it to wwvp@act.gov.au. Migration 0058 rewrites the ACT evidence and note text.
- **ACT registration type**: the passport asks for the **Registration type** printed at the top of the WWVP card (General, Role-based or Conditional; required, read automatically where possible). Role-based and Conditional ask what it's restricted to or the conditions (required). Shown on the person's qualification, portal approval cards (with a warning to check the conditions allow the role, and included in the Access Canberra email), member pages and the Control Centre review. Migration 0059 (`registration_type`, `registration_conditions`).
- **Control Centre authorisation screen**: Use a recovery code and Back to passport are now the standard pill buttons (side by side, stacked on very narrow phones), Unlock and the recovery code box match; Back to passport opens Settings.

## 0.80.0 — 2026-12-19
- **Passport organisation tiles**: with more than one organisation, they show as a grid of tiles (logo, full name, count badge) instead of a sideways strip, which clashed with swiping between tabs.
- **Someone unlinks themselves**: the organisation's admins (and admins of the places they worked) get a bell and email straight away. It stays under **Requires attention** and as a banner on Members until an admin **acknowledges** it by typing CONFIRM (recorded with their name). Closing a passport account does the same. Admin removals need no acknowledgement. Migration 0056 (`memberships.left_ack_at/by`; earlier leavers marked acknowledged).
- **Exit** from the Control Centre or the organisation portal now returns to the passport's **Settings** page (where you opened them), not Me.
- **Digital ID**: tapping the QR code opens the big QR above the Digital ID card (it was opening behind it).
- **Former members' records**: Members › Not active › **Records** opens a read-only page for anyone who left or was removed: roles held with dates, the qualifications you reviewed (decision, who and when, evidence in the viewer), kept-until date and acknowledgement.

## 0.79.0 — 2026-12-17
- **Ready to approve** (verification queue): uploads where the automated read matches everything entered (name, number, dates, approved provider), nothing flagged, not expired and not a Blue Card are grouped; review thumbnails, untick any, approve the rest together (marked in the activity log). New **Settings** in the queue turns it on or off.
- **Saved reasons for "Not accepted"** are now editable in the queue's Settings (one per line; first 6 have number keys; "Use the standard reasons").
- **Pipeline › Follow up**: unfinished sign-ups (with name, email, mobile, organisation name) and trials ending in 7 days or ended with no plan (industry, size, state, members, owner, health), each with tap-to-call, email, notes and Mark contacted. Migration 0054 (phone on enquiries).
- **Email history** on each person: every email including **sign-in links** (now logged, without the link), up to 50, with why any failed.
- **Data clean-up** (People and messages): likely duplicate accounts (same name and date of birth) with **merge** (everything moves to the kept account; the other closes and its email signs in to the kept one; blocked if both are in the same organisation), and certificates whose read name doesn't match the profile. Migration 0055.
- **Daily summary email** to the SportsVIA team at 7am Brisbane: uploads waiting (and oldest), Blue Card notices, support requests, trials ending this week, new leads, overdue invoices, reading and email failures. On/off and "Send one now" in the queue's Settings.
- Qualification editor tidy on phones and **locked until Edit is confirmed**; selected filter chips readable in light mode.

## 0.78.0 — 2026-12-17
- **Control Centre › Checking › Qualifications**: the qualification list is now in the Control Centre (it was a page in the passport): search, show retired, add, edit, retire or bring back. Qualification requests' **Add to the list** opens it there.
- **Details people fill in**, set per qualification: certificate or card number, card type (Paid/Volunteer), date obtained, expiry date, training provider, each **Required**, **Optional** or **Not asked** (with the default shown, and **Use the defaults**). The passport form and the server's checks follow it; a detail that isn't asked isn't kept. It won't save settings that leave SportsVIA unable to work out the expiry. Only changes from the defaults are stored, so defaults keep up if a qualification changes (e.g. becomes a WWCC). Migration 0053.

## 0.77.2 — 2026-12-17
- **Digital ID opens and closes smoothly**: the home screen behind it is no longer rebuilt each time; the background blur is fixed and faded in (animating a blur is slow on phones); the card no longer blurs a second time while it grows; quicker (open 0.46 s, close 0.28 s).

## 0.77.1 — 2026-12-17
- **Working with Children cards don't ask for a training provider.** The issuer is recorded automatically as that state's government (QLD Blue Card: Queensland Government).

## 0.77.0 — 2026-12-16
- **QLD Blue Card: Paid (P) or Volunteer (V)** is recorded with every card (new **Card type**, required on QLD cards; read automatically from the big P or V). A **Volunteer (V) card can't be accepted for paid work**: the form says so and points to adding it as a Volunteer Blue Card; the server refuses it too. A Paid card is fine for volunteer work. Card type shows on the record and in the verifier's check, with the read value; a mismatch is flagged. Migration 0052.
- **Working with Children cards (e.g. QLD Blue Card)**: only the **expiry date** is asked (required); the date obtained isn't. Waiting for the card with an approval email: the approval email's date instead.
- **Automatic crop finds the document by its straight edges** (works for a card held in a hand, coloured cards, white paper on white), skipping edges that run past the document's corners (a sleeve, a table edge); the brightness check is the second try, the frame the last.
- Reader understands dates like **20-Aug-2029** and 5 March 2026.
- Camera review screen: **Retake** is readable (white on a clear outline). **Take a photo** button matches Choose a photo and Attach a file.

## 0.76.0 — 2026-12-16
- **Document camera** in the passport: **Take a photo** now opens a full-screen camera with a frame to line the document up in (Certificate, Landscape or Card shapes, remembered; light button where the phone has one). The photo is **cropped to the document automatically** with a small margin (found inside the frame; if it can't be found, the frame is used). Review it, then Use photo, Retake, or Use the whole photo instead. Backups stay: **Phone camera** (the phone's own camera app), Choose a photo, Attach a file, and the Crop button.

## 0.75.0 — 2026-12-16
- **Automatic reading fixed and improved**: certificate and card photos are now read with **Llama 4 Scout** (much better at reading text), falling back to Llama 3.2 Vision. **PDF certificates are read too** (when they contain real text). Dates written day/month/year are understood. If nothing could be read, the passport now **says so** and lets a clearer photo be tried, instead of doing nothing; same if reading fails or today's reads are used up.
- Control Centre › System: **Automatic reading** panel: whether it's connected, files read in the last 7 days, and the latest errors (failures are now recorded).
- Passport: **Start your own organisation** and the share link now open the website in the browser (on its own address, in a new tab), instead of inside the installed app.
- Trial welcome page: says the trial includes everything in **Plus** (it said Basic).
- Trial sign-up step one now shows **your email** (with “Not you?”) and asks **your mobile number**, saved to your profile and carried into step two.
- **Unfinished sign-ups show as leads** in the Control Centre Pipeline (name, email, mobile, organisation name), so SportsVIA can follow up; the lead moves to Trial when they finish.

## 0.74.0 — 2026-12-16
- **Contractor compliance (Pro)**: People › **Contractors**. List what contractors need (starts with public liability insurance at $20 million, workers’ compensation, a trade licence for licensed trades, and a 12-month site induction; all editable, can be limited to trades or turned off). Add contractors with their trade and place; each gets a **private upload link** (no account) to upload certificates of currency and licences with dates, cover and numbers. Admins view, approve or reject (with a reason emailed to them), or add items themselves, e.g. record the induction they ran. Each contractor shows **Cleared to start**, **To check**, **Expiring soon** or **Not cleared** with what's missing. Daily: the contractor and admins hear 30 days before anything expires and when it does. New link (old one stops working), archive, history. Admins of a place see their place's contractors. Pro is still “coming soon”, so trials and Plus see it locked; organisations set up by SportsVIA have it. Migration 0051.

## 0.73.0 — 2026-12-16
- **Free trial sign-up in two short steps**: first your name and the organisation's name (checked straight away if it's already taken), then a few details about it. Back keeps what you typed. A trust line under the buttons: free for 14 days, no card needed, nothing charged unless you choose a plan.
- **Free trial sign-up asks about the organisation**: industry (chosen from a list), state or territory, how many staff and volunteers, contact email (filled with theirs), contact number (checked as an Australian number), and how they heard about SportsVIA (optional). Saved on the organisation; the state also sets which state's checks apply.
- New people starting a trial are now asked their date of birth on the same form (it is required for a passport and was stopping new sign-ups).
- Portal Organisation page: new “About” row so owners and admins can change industry, size and contact details.
- Control Centre: an “About them” panel on each customer page (email and number tap to contact), industry on the Customers list and in search, and the new details in the Customers spreadsheet.
- Digital ID card: no longer touches the top of the screen, sits clear of the status bar, and the hard-edged highlight that looked like an off-centre banner is now a soft glow.
- Website hero: the changing place (“on deck”, “in the water” …) now works on iPad and on devices set to reduce motion (it fades without sliding), and changes every 2.5 seconds instead of 5.

## 0.72.2 — 2026-12-13
- Website hero: “Know every person **on deck** is qualified to work” now changes the place every 5 seconds with a soft fade: on deck, in the water, on court, in the office, on the field, in the gym, on the beach, on the mat, behind the bar. Underlined in lime; stays on “on deck” for people who’ve asked their device for less motion, and pauses when the tab isn’t showing.

## 0.72.1 — 2026-12-13
- **Website and app separated**: the website is now at sportsvia-site.csdhello.workers.dev (its own Worker, `sportsvia-site`); the passport, portal and Control Centre stay at sportsvia.csdhello.workers.dev. `SITE_HOSTS` set.

## 0.72.0 — 2026-12-13
- **Website and apps on separate addresses (ready, switched off).** Set `SITE_HOSTS` to the website's own address and: that address shows the website at "/" and keeps the public report pages; app pages (/org/, /admin/, /start/, sign-in, Digital ID checks) are sent to `APP_URL`; the app address sends /site/ and /report/ to the website address. Public report links and QR posters use the website address. This stops the installed passport opening the website inside the app. The website's own copy is deployed with `npx wrangler deploy --name sportsvia-site --var WORKER_ROLE:site` and skips the daily jobs. Nothing changes until `SITE_HOSTS` is set.

## 0.71.1 — 2026-12-13
- Passport Settings: the organisation portal buttons no longer disappear when you refresh the page. (On a fresh load, a background lookup filled the list first without drawing the buttons, so the page's own lookup thought nothing had changed.)
- Pro plan (coming soon) now lists **contractor compliance** (insurance, licences and inductions before contractors start). Idea only; not built yet.

## 0.71.0 — 2026-12-13
- **Role check: scan inside SportsVIA.** Portal › Role check › **Scan their Digital ID** opens the camera in the page (like the equipment scanner); reading their QR code opens their live Digital ID right there, with their photo and compliance for your roles, then **Check someone else**. Backup: **Can’t scan? Enter their code**: their SportsVIA ID and the **6-digit code** now shown on their Digital ID under the QR code (changes every minute with it). Ten tries per 10 minutes, so codes can’t be guessed. (`POST /api/org/:id/id-check`, `pin` on `/api/id/code`)
- **Members: expiring and expired.** A panel at the top of Members with Expired, Next 30 days, 31–60 and 61–90 days; tap one to list who and what, filter by qualification, search, and tap a person to open them. (The Expiry outlook page is still there too.)
- Control Centre customer page on phones: the name has room (logo and name on one row, Open their portal full width underneath), the number tiles sit two by two instead of running off the side, and finished setup steps are dark green on pale green in light mode so they can be read.
- Portal Members on phones: ticking people no longer pushes the page around. The actions (Clear, Send reminder, Add a role…) float in one slim row just above the bottom bar, swipe sideways for more. Long email addresses wrap instead of pushing the status off the edge.
- Portal header: the small label above the organisation's name shows your role there (Owner, Admin, Approver, plus the place you look after) instead of “Organisation view”. SportsVIA staff looking in see “SportsVIA support view”.
- **“No connection” instead of “No signal”** everywhere (passport, offline equipment checks, Digital ID, Help and support, Privacy Policy, website), with a crossed-out Wi-Fi symbol on the offline notes and over the Digital ID code when it can’t load.

## 0.70.0 — 2026-12-13
- **Forms (Plus plan).** Organisations take important reports in SportsVIA instead of other apps. Portal: Compliance › **Forms**, with an **Inbox** and **Forms** tab. (migration 0049: `org_forms`, `form_reports`, `form_report_events`, `form_report_files`, `form_report_seen`)
  - **Ready-made forms** to add and change: *Incident report* (INC: injuries, near misses, damage, behaviour; questions appear only when they apply, e.g. first aid only if someone was hurt), *Child safety concern* (CSC: can be anonymous, public link on, goes to organisation admins only) and *Maintenance request* (MNT: building, plant, equipment from the register, hazard made safe?). Each has a **Manager's review** (e.g. notifiable to the WHS regulator, reported to police / child protection / Blue Card Services, cost and date fixed); required review questions must be answered before closing.
  - **Build your own forms**: 14 question types (short/long answer, pick one/any, yes/no, date, time, number, photos, how urgent, equipment from your register, person's name, tick to confirm, headings and red/amber notes), "show only if", reorder, required, report number prefix.
  - **Who can report**: everyone linked, or chosen roles/places, in the passport (+ › Make a report, or the Organisation tab's *Report something*). **Public link and printable QR poster** so parents, visitors and children can report without signing in. Managers can **Enter a report** given by phone or on paper.
  - **Anonymous reports** store no name anywhere (not even the audit log). The reporter gets a private code to read replies and add more (/report/?check=1); the passport keeps codes on the phone.
  - **Who handles them**: admins for the place + organisation admins, organisation admins only, or only named people (for sensitive forms; nobody else, including other admins, can see them, and the named people are told if the list changes). Handlers get a bell + email that never includes what the report says.
  - **Working a report**: New › In progress › Closed. Priority, assign to a handler, internal notes, messages to the reporter (by bell/email, or via their code), close with "what was done" and an optional message, reopen; a reply from the reporter reopens it. Every report kept, searchable and filterable, with a **PDF** (answers, photos, review, outcome, full history; marked Confidential for private/anonymous forms).
- Plus plan now lists Forms first. Pricing unchanged.
- **Document storage by plan**: Plus (and free trials) 10 GB, Pro 25 GB, Enterprise and organisations set up by SportsVIA 100 GB, counting the current version of every shared document. Documents page shows a storage bar (amber at 80%, red at 95%); an upload that would go over is refused with how much is used and the plan that gives more. Plan feature lists say so. (`STORAGE_GB`, `storageLimit` in plans.js)
- Portal: **Reports** is now **Reports & data**, and the evidence pack options stay folded away until you tap *Build an evidence pack* (much shorter page).
- Portal: Subscription › *Billing details* box now spaced like the others. Branding preview follows light or dark mode.
- Passport: organisation portal buttons in Settings use each organisation's branding colour.
- **Verification queue: one-click Blue Card check.** QLD Blue Cards show the name and card number with Copy buttons and **Check on Blue Card site** (or press **B**): it copies the card number and opens Blue Card Services' official validity checker in a new tab. The verifier presses Check there, then records **Valid** or **Not valid or not found** here, with the time. Valid lets them press Verified (the check time is kept on the record, as before); not valid fills in a standard note for Not accepted. SportsVIA never submits the government form itself.
- **Website: "Is SportsVIA right for you?"** (redone from the lost v0.69.0). From *Is it for me?* in the top menu or *Not sure? Take the 1-minute check* under the main buttons. Six questions one at a time with big answers and a progress bar (compliant now? how tracked? how many people? work with children? safety equipment or daily routines? more than one location?). Result: Basic, Plus if they have equipment to check, Enterprise over 500 people; a rough monthly price from the live prices; only the reasons that apply; an honest "you might not need us yet" for small, compliant organisations with a working system and no children or equipment. *Talk to us* fills in the contact form with their answers. Pricing note now says the trial includes everything in Plus.
- **Control Centre on phones** (redone from the lost v0.69.1): an Exit button beside the light/dark button takes you back to your passport, and Search is a raised SportsVIA-green round button in the middle of the bottom bar.
- Control Centre: redrawn Business, Customers, Pipeline, Invoices and Licence keys icons; the sheet's close button is a centred 44px circle.

## 0.68.1 — 2026-12-12
- **Website: a Safety section** ("Safety equipment has to work on the day it's needed"), linked from the top menu. A respectful, sombre acknowledgement of tragedies at pools and sports facilities (no specific case, child or organisation named, by choice), that staff deserve equipment that works and routines they can rely on, then equipment inspections, checklists and oversight, included in Plus, with a note that SportsVIA doesn't replace an organisation's duty of care, training or safety advice.
- Website wording: *Equipment inspections* (not equipment checks) and *Locations, businesses and clubs*.

## 0.68.0 — 2026-12-12
- **Checklists can be "one task at a time".** When setting up a checklist, choose **How staff see it**: *All on one page* (as before) or *One task at a time*. Staff then get a big card per task with large Done / Couldn't do it buttons, a progress ring, Back and Next; Done moves straight on (a problem waits so they can see the flag), and the last step has the note, photo and Submit. Finishing shows a big tick with a burst of sparks. (migration 0047: `equipment.flow`)
- **Opening screen when the passport is installed** on iPhone and iPad: always SportsVIA (the orb and wordmark on the dark green), for 15 screen sizes. The loading screen inside the app matches it, so there's no flash between them. Android already uses the app icon and colours.
- **Reports → At a glance** charts: Compliance over time (last 12 weeks), Expiring in the next 12 months (by month), Compliance by role and Compliance by location (lowest first). One colour in the organisation's accent, values written on the chart, hover for details, and *Show as a table* under each. Compliance over time builds up from now: one snapshot per organisation per day, taken when the member list loads (migration 0048: `compliance_daily`).
- **Verification queue, computer-first:** **Focus** (or F) hides the list so the document gets the room; the document stays in view beside the details while you scroll; more shortcuts (J/N next, K previous, V/A verify, P provisional, R not accepted, 1–6 standard replies, O open the document, U/Z undo, ? for the list), shown on the buttons.
- **Passport Settings: Start your own organisation** links to the organisation sign-up.
- Removed the slim orb bar on the Overview.

## 0.67.1 — 2026-12-12
- **Easier swiping between tabs**: a swipe now counts if it's mostly sideways (up to about 40° off horizontal, at least 60 px across, within 0.9 s), instead of needing an almost perfectly flat swipe.

## 0.67.0 — 2026-12-12
- **Passport feels smoother.** Tapping a qualification grows it out of the row you tapped (where the browser supports view transitions). Moving between **Me, Organisation and Settings** slides left or right, and you can **swipe** between them. The orb **celebrates** with a glow and sparks when you become compliant or another qualification is verified. A sheet (like Add a photo) closes when you move to another screen.
- **Add a photo**: Choose a photo and Take a photo are full-width buttons, one under the other, so they never wrap.
- **Members as cards on phones**, each person with a **status ring** around their initials (green, amber, red, purple or grey); the ring shows on computers too.
- **Overview**: once the orb scrolls away, a slim glass bar at the top keeps the compliance figure in view (tap it for Members).
- **Skeleton loading** (grey placeholder shapes) instead of spinners in the portal, the Control Centre and the passport's Help and support.
- **Empty states with small illustrations** in the organisation's colour: equipment, checklists, documents, members, approvals, roles, training, support and passport notifications.
- **One button system** across the passport, portal and Control Centre (`public/ui.css`, loaded last everywhere): the same heights, rounding, small size, ghost style, focus ring and press effect.
- **Light and dark mode follow the organisation's colour** in the remaining places that were still SportsVIA green: the active side-menu item and tabs, report cards, chips and template picks, switches, progress bars, search results and Business tags.

## 0.66.1 — 2026-12-12
- **Privacy Policy 1.1** (updated 12 December 2026): now covers profile photos (shown on the Digital ID scan), equipment inspections and checklists, the in-app QR scanner (camera used on the phone only, nothing kept), staff training records, support requests and screenshots, two-step sign-in secrets and recovery codes, notifications and emails, website enquiries and organisation billing contacts, the SportsVIA team's limited access and the read-only support view, location/business/club admins seeing only their part, logged and owner-notified contact-detail downloads, offline copies on the phone, the 7-year clean-up and the 30 days to download when an organisation leaves. Fixed: it wrongly said we don't collect date of birth. Help and support added as a way to contact us. Everyone is **not** asked to agree again (how information is shared hasn't changed).

## 0.66.0 — 2026-12-12
- **Help and support.** Passport: Settings → *Help and support*. Organisation portal: Settings → *Support* (owners, admins and approvers; the whole organisation's requests in one list).
  - **Common fixes** first, for things people can sort themselves: Samsung Internet's High contrast mode turning text green, a QR code that won't load, no sign-in email, a lost authenticator phone, an out-of-date app. The list lives in `src/support.js` (TROUBLESHOOTING), so new fixes are one line each.
  - **Ask SportsVIA for help:** a topic, subject, message and an optional screenshot (made smaller on the phone). Each request gets an ID like **SR-1001**.
  - A conversation thread with replies both ways. Customers can mark a request resolved; replying to a resolved one opens it again.
  - SportsVIA's replies arrive in the bell **and by email**.
- **Control Centre → Support requests** (needs the Support permission): tabs for Needs us, Open, In progress, Waiting on customer, Resolved and All, with counts; jump straight to an ID (type SR-1001 or 1001). Each request shows the thread, the person (and organisation) with links to their records and their other requests, and lets you reply, **Send and resolve**, add an **internal note** only the team sees, change status, assign it to a team member and flag it high priority. New requests and replies notify the team; Today shows how many are open.
- The Digital ID card's **Back** bar is now bright SportsVIA green.

## 0.65.0 — 2026-12-12
- **Digital ID is a liquid-glass card.** Tapping the ID button grows a frosted glass card out of the button, over Home (blurred behind), with a soft light sweeping across it; a full-width **Back** bar along the bottom of the card, tapping outside, Escape or the phone's Back shrink it back into the button. Light mode gets frosted white glass. Reduced-motion settings get a simple fade.
- **No more jumping or resizing.** Home stays put underneath, background refreshes update the card in place without re-animating, and a still-live QR code is reused instead of flashing a spinner.

## 0.64.0 — 2026-12-12
- **Easier side menu on tablets and computers.** Home is one item now; Role check, Notifications and Expiring are big tiles at the top of the Overview (on every screen size), with Inspections alongside. Side-menu items are taller to tap.
- **Clearer section headers** in the side menu (People, Compliance, Settings): bigger, in the organisation's colour, with a line above each.
- **Download all data moved from Subscription to Reports** (owners only, same CONFIRM and two-step checks). Subscription keeps only *Leave SportsVIA*, which points to Reports for the download.

## 0.63.0 — 2026-12-12
- **Exports moved to Reports and locked down.** The Export buttons are gone from Members and the Expiry outlook. Reports has a **Spreadsheets** section (Members, and Expiring in the next 30/60/90 days), made on the server so every download is recorded.
- Only owners, admins and approvers can download spreadsheets; location admins only get their part.
- **Contact details are opt-in.** By default a spreadsheet has names, SportsVIA IDs, roles and status. Ticking *Include contact details* (email, phone, date of birth) asks you to type CONFIRM and, if the organisation requires two-step sign-in, for a code from the last 10 minutes. The other owners get a notification.
- **Download all data** is for owners only, behind CONFIRM and the same two-step check, and the other owners are told. Leaving organisations download it from Subscription.
- Report history now lists spreadsheets, the ACT staff list and all-data downloads, marking those with contact details.
- Spreadsheet cells that look like formulas are saved as plain text.

## 0.62.0 — 2026-12-12
- **In-house training is in every plan again.** Organisations record their own inductions and training on any plan. Pro now lists *a training platform for your people* (not built yet), and Basic lists *Record your own in-house training*.
- **Bigger rows** on the phone Settings and Compliance menus: larger icons, bigger titles and more room to tap. Their icons use the organisation's colour.

## 0.61.1 — 2026-12-12
- **Four more branding colours:** Yellow, Orange, Pink and Light grey. Text in that colour is darkened (light mode) or lightened (dark mode) automatically so it stays readable; compliance colours stay green, amber and red.

## 0.61.0 — 2026-12-12
- **Parts of the portal follow the plan.** Basic: no Inspections, Checklists, Documents or Training. Plus: adds Inspections, Checklists and Documents. Pro: adds Training. Locked parts stay in the menus with a small lock tag (**Plus**, or **Soon** for Pro) so organisations can see they exist. Opening one shows what it does and an **Upgrade to Plus** button (owners go straight to choosing the plan); Pro parts show **Coming soon**. They're left out of Getting started.
- Locked on the server too (403 with the plan needed), and staff no longer see checks or documents from an organisation whose plan doesn't include them.
- Free trials get Plus. Organisations set up by SportsVIA with no plan (GSA, the demo, pilots) keep everything; setting a plan for one in the Control Centre applies the locks.
- The Organisation view tag uses the organisation's colour in dark mode too.

## 0.60.0 — 2026-12-12
- **New prices and plans.** Basic $2, Plus $3, Pro $4 per member a month (annual about two months free: $1.67, $2.50, $3.33; monthly minimums $20, $30, $40).
- **Plus is available now** alongside Basic. Plus adds equipment registers and inspections (QR codes), checklists and document uploads. Pro (coming soon) adds compliance training, best-practice policy templates and advanced reporting.

## 0.59.2 — 2026-12-12
- **Light mode uses the organisation's colour** like dark mode does: the page background glow, the Organisation view tag, the phone header outline and button shadows now follow the accent colour instead of staying SportsVIA green.

## 0.59.1 — 2026-12-12
- **Reports opens smoothly** like the other pages: it waits for its data and draws once, instead of drawing and then redrawing a moment later.

## 0.59.0 — 2026-12-12
- **Everything is at a location.** Businesses and clubs can no longer sit at the organisation level: a business is always at a location, and a club is at a location or inside a business there. The add form asks which location (and picks it for you if there's only one); moving something away from every location is refused. Anything older that isn't at a location shows under **Needs a location** on Structure until it's edited.
- The **Setup** menu is now called **Settings**.
- The **Setup guide** leaves the menu once the Getting started steps are finished.

## 0.58.1 — 2026-12-12
- **Organisation page tidied** for phones: logo and name on one row (the name no longer squashes into a narrow column), the address under it, and the three counts in an even row underneath. Branding is no longer on this page; it stays its own item under Settings.

## 0.58.0 — 2026-12-12
- **Structure is a simple list** (it's a settings page): the organisation (tap for the Organisation page), then each location with its businesses and clubs indented under it (clubs inside a business under that). Each row shows just the name, code and a short line (suburb and region, or Business / Club). **No compliance or counts.** Tap any row for its details (address or location, region, part of, people with roles, admins) and actions: add an admin, add a business or club, edit, change history, archive. Search and grouping appear for larger organisations.
- Phones: tidy header: title, then one row with icon buttons for the guide and the chart and a **+ Location** button.

## 0.57.0 — 2026-12-12
- **Safety checks for structure changes.** Who can change what (checked on the server): organisation admins can edit or archive anything; location admins only the businesses and clubs at their location; business and club admins can't change the structure. Before a move or an address change that changes the state, the portal shows what it affects (people with roles there, a state change and its different checks, equipment, parts inside it) and asks to confirm (`409 needsConfirm` + `impact`, then `confirm: true`).
- **Type CONFIRM for big changes**: after seeing what a move or state change affects, the person types **CONFIRM** to make it (checked on the server: `confirm: "CONFIRM"`).
- **Change history** for every location, business and club (••• → Change history): who added, edited, renamed, moved, archived or restored it, with current people and equipment (`GET /units/:id/history`).

## 0.56.0 — 2026-12-12
- **Setup → Organisation** (new page): the organisation as a whole: its name, logo and counts, **organisation admins** (add, remove), **address**, **code**, a link to Branding, and **two-step sign-in** (moved here from Branding). Structure keeps the overview (locations, businesses, clubs, people) with a link to it.
- **Businesses and clubs are assigned to a location** instead of having an address: choose the location (or "across the organisation"); a club can also be part of a business there. They use the location's address and state. Editing can move one to another location (`PUT /units/:id` with `parentId`). Locations keep their address, code and region.
- Location admins can be removed from the location view.
- **No visible scrollbars** anywhere (passport, portal, Control Centre, website, sticker page); scrolling still works by touch, trackpad, wheel and keyboard.
- Examples use a fictional company (Lumen Leisure Group, Riverbend Aquatic Centre, Wattle Grove Leisure Centre, Riverbend Swim Club).

## 0.55.0 — 2026-12-12
- **Structure redesigned around locations** (portal → Setup → Structure): the organisation at the top (counts, admins, address, code); a **directory of locations** on the left (search names, codes and suburbs; group by Region / State / None; a coloured dot for compliance) and the **chosen location** on the right: address, region, code, counts (businesses, clubs, people, compliance), location admins, and its **businesses and clubs as tiles** (people, admins, compliance, ••• for admins, clubs inside, edit, archive). Businesses are separate at each location; clubs can sit at a location or inside a business. Phones: the list, then the location with ← Locations. One location: just that location. Kinds are now **Location · Business · Club** everywhere (structure chart PDF too).
- **What do these mean?** on the Structure page (and “What’s the difference?” in the add forms): plain definitions of Organisation, Location, Business and Club, what each one’s admins see, and a worked example with a fictional company (Lumen Leisure Group → Riverbend → Learn to Swim, Fitness Gym, Riverbend Swim Club).
- **Regions**: locations can belong to a region the organisation names (migration 0045 `org_units.region`).
- **Codes**: the organisation and every location, business and club can have its own code (e.g. NL-LTS), unique in the organisation, shown and searchable (`org_units.code`, `organisations.code`).
- **Two-step sign-in for organisation portals**: Settings → Two-step sign-in lets an organisation require an authenticator code for everyone using its portal (asked every 12 hours; `ORG_TWO_STEP_HOURS`). Set it up for yourself first; the portal walks people through setup (QR, recovery codes) or asks for the code. Passports are never blocked.
- Portal pages **rise in when you switch tabs**, like the passport.

## 0.54.0 — 2026-12-11
- **SportsVIA team** in the Control Centre (Team → SportsVIA team, `src/team.js`, migration 0044): add staff by email (now, or when they first sign in), give each person a **role**, change or remove them. Shows who has two-step set up and when they were last active.
- **Roles are sets of permissions**: Check qualifications · View customers and people · Open support view · Sales · Billing and licences · System · Manage the team. Built-in roles: **Owner** (everything, fixed), **Checker**, **Support**, **Sales and billing**; owners can edit roles and make their own.
- Enforced on the server for every Control Centre address (`permFor`), the support view and seeing people's documents; the Control Centre only shows what each role can use (menu, phone bar, search, Today).
- Guard rails: people in ADMIN_EMAILS are always owners (changed only in Cloudflare); the team always keeps an owner; you can't remove yourself; roles in use can't be deleted.

## 0.53.3 — 2026-12-11
- Organisation portal on phones: the big top tile is now **one slim header**: logo, a lime **ORGANISATION VIEW** tag (or Support view) over the organisation's name, a search button (opens the search box) and **Exit**. The compliance status stays on the Overview. Computers unchanged.

## 0.53.2 — 2026-12-11
- QR stickers show the **organisation's logo** in the header (on a white tile), or its name if there's no logo.
- Sticker page **stays white with dark mode on**: it opts out of the browser's dark mode, and the QR code is drawn as an image so it can't be recoloured.

## 0.53.1 — 2026-12-11
- Passport **Settings opens smoothly**: the organisation portal buttons and role badges are fetched ahead of time and kept, so the page appears whole instead of jumping when they arrive; cards rise in one after another like Me.

## 0.53.0 — 2026-12-11
- **Equipment grouped by site and location** on the portal Inspections page (site headings with counts, then each location).
- **How to get to it**: equipment can have a short note (e.g. "Key on the front desk hook", migration 0043 `access_note`). Before scanning, staff see the equipment photo, the site and location, and that note under **Where to find it**.
- **New QR stickers**: bold design with a SportsVIA header, a lime **SCAN TO INSPECT** band, a large black-on-white code in a lime frame, the equipment name, site and location, how often, and "Open SportsVIA → + → Inspect equipment". Large (86 mm) or Small (56 mm); colours print. "Print QR codes" is now **Print stickers**. (The old sticker told people to use their phone camera.)
- Wording: **equipment inspections** everywhere (no more "equipment checks").

## 0.52.0 — 2026-12-11
- **In-app equipment scanner**: + → **Inspect equipment** opens the camera in the passport and reads the equipment's QR code (the phone's built-in QR reader where there is one, otherwise SportsVIA's own reader, `public/qrscan.js`, no outside code). Works with no signal by matching the scan to checks saved on the phone.
- **Equipment inspections need an in-app scan**: the inspection only opens after scanning, and the server only accepts it with the code read from the sticker (`qr`). Scanning with the phone's own camera opens a page that says to use the app's scanner. Checklists (opening, closing …) don't need a scan. Who can do each inspection is still whoever the organisation assigned.
- A piece of equipment's QR code doesn't change when its name or questions change; only **Replace QR code** (or archiving) changes it.
- Passport Organisation tab: **Policies and documents** shows only what's still to read, with a **View documents** button for the rest.

## 0.51.9 — 2026-12-11
- Organisation portal: **Checklists** is its own page in the menu (Compliance → Inspections · **Checklists** · Documents · Reports), with its own counts, "Couldn’t be done" list, recent completions and empty state. **Inspections** now shows equipment only. Requires attention items link to the right page.

## 0.51.8 — 2026-12-11
- Control Centre **Today redesigned**: a greeting with one status line ("All caught up" or "3 things need you"), four key numbers (to check, checked this week, active members, organisations), then Requires attention and a tidy **This week** list. Smaller, calmer headings.
- Phones: the Control Centre header is one slim row, and only the current tab in the bottom bar is coloured.

## 0.51.7 — 2026-12-11
- **Digital ID QR code**: black on a white background (drawn as an image, so a phone's dark mode can't recolour it), with the moving colours in the frame around it. Full-screen view has the SportsVIA logo and a dark background.
- **Delete notifications**: an × on each notification, plus **Clear all** (tap twice to confirm).
- **Control Centre authorisation screen** redesigned: a calm, professional sign-in panel (still dark, monospace details, granted in lime, denied in red) instead of the movie-style screen.

## 0.51.6 — 2026-12-11
- Control Centre two-step code is now asked again **every 2 hours** (was 12).

## 0.51.5 — 2026-12-11
- Control Centre two-step code is asked again **every 12 hours**, not just once per sign-in (`ADMIN_TWO_STEP_HOURS` can change it).
- The authorisation screen only appears when the code is needed. Already authorised? The Control Centre opens straight away with **Authorisation approved … ago**, and the side menu shows **Authorised … ago**.

## 0.51.4 — 2026-12-11
- **Two-step code on the Control Centre opening screen**: admins type their authenticator code into the code boxes. Right code → Access granted → in. Wrong code → red **Access denied**, then back to the passport. Recovery codes and Back to passport are on the same screen. First-time setup still happens in the passport.
- Two-step sign-in: the **Turn on two-step sign-in** / confirm button now sits clearly below the code box instead of overlapping it.

## 0.51.3 — 2026-12-11
- Control Centre opening sequence now plays **every time** you open it and takes about **2 seconds**. Tap or any key still skips it.
- Portal **Overview** tidied: every box sits one under another at the same width, and nothing runs off the page on a phone (quick links are two across).

## 0.51.2 — 2026-12-11
- Control Centre **opening sequence**: an authorisation code is entered digit by digit over a moving grid, then "Access granted". Once per session; tap or any key skips it; off for people who prefer reduced motion.
- **Side menu no longer jumps**: moving between pages keeps the menu exactly where it was and only swaps the page.
- **Light mode**: deeper greens for the selected menu item, pills and links, so they read clearly on white.
- **Announcements** redesigned: full-width form, choose the audience with two clear options, a live **How it will look** preview and the sent list beside it on a computer. Fixed Control Centre forms being squeezed to the right.
- **Today**: recent activity moved off the page (a link to the Activity log instead).

## 0.51.1 — 2026-12-11
- Passport: the "Share your passport with your workplace" card is now a **small pop-up above the bottom bar**, shown only while someone isn't linked to an organisation. Tap it for how it works, **Share** to send the link, or × to hide it for a week. The automatic one-time sheet is gone.

## 0.51.0 — 2026-12-11
- **Control Centre rebuilt for running the business**
  - **Layout**: grouped side menu on a computer (Overview, Customers, Checking, People and messages, Insights); on a phone a bottom bar (**Today · Queue · Search · Customers · More**) with every section under More. **Search everything** (Ctrl/⌘ K): customers, people, invoices, licence keys and pages.
  - **Business**: estimated monthly and yearly revenue (ex GST), members billed, trial pipeline, trial-to-paid rate (90 days), invoices outstanding and overdue, customers needing a nudge, customers by stage, plan mix, biggest customers, and 12-month charts (new customers vs sales, active members, invoiced vs paid).
  - **Customers** (replaces Organisations): every organisation with stage, plan, members (and change over 30 days), value a month, **health score**, when an admin last signed in, open tasks, and flags (At risk, Likely to buy, Quiet, Never signed in, Plan ending, Invoice overdue). Filters, search, sort and a spreadsheet.
  - **Pipeline**: website enquiries as leads with stages (New, Contacted, Demo booked, Started a trial, Won, Lost), trials by days left, trials ended without a plan, recent paying customers, and a **referral leaderboard**.
  - **Invoices**: create invoices outside Stripe (lines, quick licence lines, GST or not, payment terms), numbered SV-0001…, **PDF** (a tax invoice once the ABN is set), mark sent / paid / cancelled, outstanding, overdue and paid-this-month totals. **Business details** (name, ABN, address, bank account, terms) print on every invoice. Customers see sent and paid invoices on their Subscription page to download.
  - **Notes and follow-up tasks** on every customer's page; tasks due show on **Today** with a tick box.
  - **Announcements** to every organisation's owners and admins, or to every passport (under the bell).
  - **Activity log**: everything that happened, searchable, with older entries on demand.
- **Subscription page (portal) tidied**: one plan card with active members and the estimate, **How you're billed** now opens as a pop-up, invoices from SportsVIA listed with PDFs, payment only when online billing is on, billing details folded away, and a compact Your data row. Managed organisations now see their usage and invoices too.
- Migration 0042.

## 0.50.0 — 2026-12-11
- **Licence keys** (Control Centre → **Licence keys**) for plans billed outside online payments: choose the plan, length (1–36 months), an optional member limit and a note (invoice number, promotion), and optionally the organisation. Switch it on for them straight away, or give them the key (SV-XXXX-XXXX-XXXX) to enter on their plan page (**Have a licence key?**). Keys work once; a new licence starts when the current one ends; cancelling a key in use ends that plan now. Migration 0041.
- **SportsVIA controls subscriptions**: each organisation's page in the Control Centre has a **Subscription** panel to set what they're on (managed by SportsVIA, free trial until a date, or a plan, paid by invoice, monthly or yearly, with an optional end date), give a licence, and **Deactivate / Reactivate**.
- **Deactivated** organisations' portals are locked with a message to contact SportsVIA (their owner can still download their data; staff passports aren't affected).
- When a plan with an end date (or a licence) ends, the portal is read-only for 30 days, then closes, like a trial. Control Centre Today shows **plans ending in the next 30 days**; the Organisations list shows each one's plan and end date.

## 0.49.0 — 2026-12-11
- **Grow through staff**: people using the passport without an organisation see a **Share your passport with your workplace** card on Me, and once a short pop-up explaining how sharing works (get linked by your organisation; not on SportsVIA yet? send them our link, free 14-day trial). **Share SportsVIA with them** opens the phone's share sheet with a ready-made message and the website link (or copies it).
- **Referrals**: the shared link carries the person's SportsVIA ID; if that workplace starts a trial, the organisation records who shared it (`organisations.referred_by`, migration 0040), shown on the organisation's page in the Control Centre.

## 0.48.2 — 2026-12-11
- Home: more space above and below the orb, and around the line under it.
- Bottom bar renamed: **Home → Me** (person icon) and **Me → Settings** (gear icon); the Settings page title matches.

## 0.48.1 — 2026-12-11
- **Apps reload themselves after an update.** Every API answer now carries the live version (`x-sv-version`); an app that was already open when a new version went live reloads once, so nobody is left on an old screen (e.g. the setup screen without the date of birth field) talking to a newer server. Passport, portal, Control Centre and sign-up pages.

## 0.48.0 — 2026-12-11
- **Field encryption**: with the `DATA_KEY` secret set, dates of birth and licence/card numbers are stored encrypted (AES-256-GCM) and decrypted only inside the app. The same value always encrypts the same way, so the duplicate-certificate check still works. Older values are encrypted each morning (or now, from the Control Centre).
- **Weekly encrypted backups** to R2 every Sunday (last 12 kept), plus **Make a backup now** in Control Centre → System, and `scripts/restore-backup.js` to read one.
- **7-year clean-up** each morning: organisation copies for links that ended over 7 years ago are removed and the link anonymised; old activity history and email logs are deleted. Passports are untouched.
- Control Centre → System → **Data protection** shows whether encryption is on, anything still to encrypt, and the latest backup.

## 0.47.0 — 2026-12-11
- **Organisation structure chart** (PDF): Reports → **Organisation structure**, or **Chart** on the Structure page. A tree of the organisation and every site, sport and club, with each part's address and state, its admins and approvers, the roles held there, and how many of its people are compliant. Summary of people, compliance, parts and **parts with no admin**. Part admins get the chart for their part.
- **Admins and approvers are chosen from your members**: "+ Admin" now opens a member search (name or email, with their roles). Anyone not yet a member is invited first (with the usual invite link), then added once they've accepted. The server refuses anyone who isn't a linked member.

## 0.46.0 — 2026-12-11
- **Checklists**: organisations can push a flow of tasks to staff, like an **Opening** or **Closing** checklist. Inspections → **+ Checklist**, with ready-made Opening, Closing, Pool opening and Shift handover lists. They use everything equipment checks have: chosen days, due-by time and reminders, assigning to roles, places or people, QR codes, working offline, history and the inspection log.
  - New step type **Task to tick off**: staff tap **Done**, or **Couldn’t do it** and say why. A task not done is flagged to the organisation with the reason (no separate note needed). Checklists can mix in readings, yes/no, photos and written answers.
  - Passport: checklists have their own section on the Organisation tab with a **Start** button, and show in Up next by name. Migration 0039.
- **Structure page tidied**: one **+ Add** button (choose site, sport or club), a shorter intro with the Setup guide link, admins shown as name over email with their role as a small tag, and each card's rename/archive moved into **Options**.

## 0.45.0 — 2026-12-11
- **Document icons**: organisations can give each document a **colour** (10 to choose from) and an **emoji** (quick picks, or type your own), so staff can tell documents apart at a glance. Shown in the passport (Organisation tab, documents list, reader) and the portal's document list. Documents without one keep the file type badge. Migration 0038.
- **Equipment checks** on the Organisation tab are now clear full-width rows: photo (or a status-coloured icon), name, place, status, and a **Check** button when one is due.

## 0.44.0 — 2026-12-11
- **Date of birth is now required** in staff details, because Blue Cards and other Working with Children Checks are checked against it. New people enter it when setting up their passport; everyone else is asked once ("One more thing") next time they open the app. It can be changed on Me → Edit (changes are audited).
- Shown to: organisations the person is linked to (member page), SportsVIA checkers in the verification queue ("check it matches the card"), and filled in on the **ACT staff list** for Access Canberra.
- The **ID** button is now a round button the same size as the bell (QR icon; × when the Digital ID is open).
- The line under the orb now wraps onto a second line instead of being cut off.
- Privacy notice updated (version 2), so everyone is asked to agree again; Privacy Policy updated 11 December 2026. Closing an account removes the date of birth. Migration 0037.

## 0.43.0 — 2026-12-11
- Passport home: the **My status / Organisation / Digital ID** switch is gone. **Digital ID** is now a round **ID** button next to notifications (tap again, or ×, to close). **Organisation** moved to the bottom bar (Home · Organisation · + · Me) with its waiting count, for anyone linked to an organisation.
- The orb is **amber, "Compliant · Needs updating"** when you're only compliant because something was accepted provisionally (e.g. a Blue Card application), with "Compliant for now: add your actual card once it arrives" underneath.

## 0.42.1 — 2026-12-11
- **How you're billed**, made clear everywhere: Subscription has a new panel (active members only, counted every morning, the bill follows the count day by day, part-month amounts on the next invoice, the minimum) with a worked example in the organisation's own plan prices. The plan choice screen, website FAQ and pricing text, and the draft Terms say the same.
- Subscription's monthly chart now shows the **average** active members per day (what each month costs), not the highest.

## 0.42.0 — 2026-12-11
- **Public website** at `/site/`: home, how it works, features, pricing with a member calculator (prices from `src/plans.js`), FAQ, contact form, and draft **Terms of Service** (`/site/terms.html`, for legal review). With a domain, add it to `SITE_HOSTS` and `/` on that domain shows the website.
- **Website enquiries**: contact form messages go to Control Centre → **Website enquiries**, and show in Requires attention until marked answered.
- **Active member count**: at the top of Members (with invited and no-current-role counts), and **Active members** across all organisations on Control Centre Today.
- **Usage history**: every morning each organisation's active member count is saved; Subscription shows the highest count per month.
- **Billing details** on Subscription: name on invoices, billing email, ABN (checked) and address.
- **Online billing with Stripe, built but switched off** (`BILLING_MODE = "off"`). When switched on: choosing a plan goes to Stripe's payment page, the plan starts when Stripe confirms, the member count is sent to Stripe daily (plan minimums kept), invoices appear on Subscription, owners manage payment in Stripe's portal, and cancelling makes the portal read-only for 30 days. Migration 0036.
- **Control Centre Today redesigned**: clear cards, no sideways scrolling on phones, tappable rows with counts, speed compared with last week, repeated activity grouped, and the ID_SECRET warning collapsed to one line.

## 0.41.2 — 2026-12-11
- Organisation overview and Control Centre Today: **Needs you now** is now **Requires attention**.

## 0.41.1 — 2026-12-11
- The once-a-day pop-up now says **Outstanding tasks for your organisation** (or **Overdue tasks…** when something's late) instead of "Your workplace needs you".

## 0.41.0 — 2026-12-10
**Calmer screens, Control Centre reports, not-active members**
- Passport opens straight to your last-known status, then updates (a thin line shows while it does).
- Equipment checks are easier one-handed: big Yes/No buttons, larger answers, a progress bar with Submit always at the bottom, and the next question scrolls into view.
- Organisation overview is grouped into **Needs you now**, **Coming up** and **All good** instead of tiles and one long list.
- Members: a **Not active** section lists people who left or were removed (with how long their records are kept), declined invitations, and linked people with no current role, with **Invite again**.
- Control Centre: **Today** only shows what needs doing (or "All caught up"); new **Reports** page with growth, checking speed, monthly charts, most added qualifications, workplace compliance use and an organisations table, for 7 days to 12 months, with CSV downloads.

## 0.40.0 — 2026-12-10
**Equipment checks with no signal**
- Each assigned check's questions are saved on the phone whenever the passport opens with signal, so a check can be opened in a plant room or basement with no signal.
- Submitting with no signal saves the check (answers, photos, note, out-of-service, scanned) on the phone: "No signal, so it's saved on your phone. It'll send by itself when you're back online." Equipment checks shows **Saved on your phone**, and a note shows how many are waiting; a saved check no longer shows as due.
- Saved checks send automatically when the phone is back online, when the app is opened again, or when you return to it ("1 equipment check sent"). If one can't be sent (e.g. the equipment was removed), you're told why.
- The check keeps the time it was done (up to 7 days back) and counts in that day's period; admins see "done with no signal, sent 10 Dec, 2:15 pm". Migration 0035.

## 0.39.0 — 2026-12-10
**Working with Children: state steps and the exemptions register**
- New portal page **People → Working with Children** (Blue Cards stays for Queensland's linking and notices).
- **State steps** with due dates, To do items, and links to each state's system:
  - Victoria: record each person in **WWC Connect** within 7 days of a worker starting (21 days for volunteers).
  - Tasmania: add your organisation to the person's **RWVP** within 10 working days of starting, and remove it within 10 working days of leaving.
  - NSW: **verify the check with the Office of the Children's Guardian** before they start.
  - Mark done with the date and an optional note; undo if needed. Steps due within 7 days, or overdue, also show on the Overview's To do.
- **Exemptions register**: who's working with children without a check and why (parent volunteer, under age, short-term, interstate visitor, close relative, registered teacher or police, incidental contact, or another exemption with a note), the state, and from/until dates. While an exemption is in use, the person's WWCC requirement shows as **Exempt** and counts as met; it's left out of state steps. Ended exemptions stay on the register as history. The form warns that exemptions differ by state and never cover overnight camps or close personal care in QLD and TAS.
- **ACT staff list**: everyone with a role in the ACT, with their WWVP registration number and expiry, and **Download for Access Canberra** (spreadsheet file; add dates of birth before sending, as SportsVIA doesn't hold them).
- Reports and the passport show "Exempt" where it applies. Migration 0034.

## 0.38.0 — 2026-12-10
**Passport**
- Home tabs: **My status** | Organisation | Digital ID.
- Organisation tab redesigned as a hub: a header in the organisation's own colour with its logo and your compliance there; a switcher when you belong to more than one organisation (remembered on your device); **Up next** (checks due, overdue first, and documents to read) as large tappable rows; **Equipment checks** as photo tiles with status; Policies and documents; Your roles with places and dates.
- The + button has **Add equipment check** (for anyone with checks), showing how many are to do.
- Unlinking is harder: it's tucked into "Leave this organisation" at the bottom of your link page, explains what happens, and you type UNLINK to confirm ("Keep me linked" is the default).
- **Provisional cards**: a provisional qualification (such as a blue card accepted from the approval letter) now says to add your actual card when it arrives, with an **Add my actual blue card** button. It also appears under Needs attention on My status until the real card is added.

## 0.37.0 — 2026-12-10
**Passport: workplace tasks live in the Organisation tab**
- Status tab: the Equipment checks, Policies and Your organisations cards are gone. In their place, a **Workplace tasks** banner shows when an organisation is waiting on you ("GSA: 1 equipment check and 1 document to read"), and a sheet pops up once a day when you open the app with something outstanding (Later / Show me).
- Organisation tab redesigned: header with logo and your compliance there, quick counts (checks to do, to read, roles), then **Equipment checks** (with photos and status: due, overdue, done, out of service) and **Policies and documents** (to read / read) listed right there, then Your roles, then your link.

**Document audit (portal)**
- Documents → **Audit**: every shared document with its version and last update, whether it's **current**, **review due soon**, **review overdue**, **not updated in over a year** (no review date) or needs **replacing with a PDF**, and how many people have confirmed reading the current version. Summary tiles for current, review due, need action now and reads confirmed.
- **Download as PDF** in the SportsVIA report style, for auditors and boards.

## 0.36.1 — 2026-12-10
- Document viewer: every page carries a faint diagonal watermark with the viewer's name, the date and "SportsVIA" (drawn on the device, not stored), so a screenshot or photo shows where it came from.
- Upload form: a note on how SportsVIA protects shared documents and that screenshots can't be prevented. Documents page wording updated to match.
- Privacy policy (updated 10 December 2026): read confirmations for shared documents, and how shared documents are protected (viewer, no download, watermark, screenshots can't be prevented).

## 0.36.0 — 2026-12-10
**Documents open inside SportsVIA, with no download**
- Staff read shared documents in a full-screen viewer in the passport: PDFs page by page (PDF.js 6.2, bundled in /vendor/pdfjs, Apache-2.0), with zoom; images and text files shown directly. No download or "Open with" prompt, and long-press/right-click saving is turned off in the viewer.
- The file itself is only handed to the viewer: opening its address directly is refused ("Open this document in SportsVIA"), and it isn't cached.
- Must-read documents are confirmed from the viewer ("I've read and understood this" at the bottom), so staff open it before confirming.
- Organisations upload PDFs, images or text files. Word, Excel and PowerPoint can't be shown in the viewer, so the upload asks for a PDF instead ("Save it as a PDF, then upload that"). Any Office file shared earlier shows "Ask your organisation to share it as a PDF".

## 0.35.0 — 2026-12-10
**Getting started, finished properly**
- The checklist now separates the four essentials (address, roles, invite people, someone accepts) from the optional extras (logo, equipment, policy), with progress counted on the essentials.
- Once the essentials are done it becomes **You're all set up**, with the optional extras listed and a **Finish setup** button. Finishing hides it for every admin of the organisation, on any device (saved on the organisation, migration 0033). It also finishes by itself once every step is done.
- The Setup guide has "Show it on the overview again" if you want it back.

**Document form**
- The end of the form is now a tidy options panel: a switch for "Ask staff to confirm they've read it" (with what that means), and a **Review date** with quick picks: None, In 1 year, In 2 years, or Pick a date.
- Review dates now remind you: admins for that place get a notification 30 days before and on the day, and the Overview To do shows documents due for review.

**Tests**
- A test blue card dated January 2024 had started reading "renew soon" since blue cards became 3-year; moved to 2025.

## 0.34.0 — 2026-12-09
**Getting started for new organisations**
- Overview: a **Getting started** checklist that follows real progress: add your address, set up roles, invite your people, someone accepts, plus optional logo, first equipment check and first policy. A progress bar, the next step highlighted, a button on each step, and Hide (the Setup guide stays under Setup). It disappears once everything is done.
- A brand-new organisation sees just the welcome and the checklist; once roles or people exist, the checklist sits above the orb until it's done.
- Members: a proper empty state ("Invite your first people") with both invite buttons, a note about start dates, and a tip to set up roles first.

## 0.33.0 — 2026-12-09
**Daily checks on chosen days**
- A daily check can run on chosen days only (e.g. Mon–Fri for a place closed on weekends). Mon–Sun buttons appear under Daily; all are on by default.
- On days off there's no check for staff, no reminder or overdue alert, and nothing is marked missed. "Missed last time" looks at the last check day, and the inspection log PDF only counts check days.
- Staff can still do the check on a day off by scanning its QR code.
- Equipment shows "Daily (Mon–Fri)" and, on a day off, "No check today".

## 0.32.2 — 2026-12-09
- Passport **Renewals coming up**: one line per certificate. Older copies that a newer one has replaced no longer show, and a certificate whose renewal is already in says "Renewal being checked" instead of counting down.
- The same certificate can't be added twice (same qualification, dates and card number): "You've already added this certificate." The Submit button also ignores a second tap.

## 0.32.1 — 2026-12-05
- Passport Home: **Renewals coming up** shows only what expires in the next 60 days (plus anything in its grace period). Otherwise it says "Nothing expires in the next 60 days. We'll remind you when a renewal gets close."

## 0.32.0 — 2026-12-05
**Get-ready reminders for people starting later**
- As soon as someone is linked to a role (accepting an invitation, or a role added to someone already linked), they get a message in the app and by email listing what they need before their start date.
- Then again 14, 7, 3 and 1 days before they start, and on the day, until they have everything. Nothing is sent once they're ready, or when all that's left is waiting on the organisation or SportsVIA.
- The organisation sees these on the Reminders page ("Getting ready to start" filter) and on each person's reminder history. A reminder sent by the team now says what's needed before the person starts.
- Billing: people whose role starts later count as linked members (unchanged); the Subscription page now says so.

## 0.31.0 — 2026-12-05
**Start and end dates for roles: onboard without going non-compliant**
- Invite someone (one at a time or from a spreadsheet), or add a role, with a **start date** up to a year ahead and an optional **end date**.
- Until the start date the role shows as **Starting** and doesn't count against the organisation's compliance. Once the start date arrives, it counts like any other role. With an end date, the role ends by itself.
- Organisations still see what's missing before day one: "Ready" or "Not ready" on the person page, a To do item for anyone starting within 14 days who isn't ready, a "Starting soon" filter in Members, and "starting soon" in the Overview summary.
- Staff see **Get ready** on their passport orb ("4 things needed before you start 17 Dec"), then **Ready to start**.
- **Dates** on each role lets admins change them. Once a role has started, its start date can't be moved later, so it can't be used to hide someone who is already working.
- Role check and the Digital ID page show "Not started yet" with the start date.

## 0.30.0 — 2026-12-05
**Working with Children Checks for every state and territory**
- Added paid and volunteer checks for NSW, VIC, WA, SA, TAS (RWVP), ACT (WWVP) and NT (Ochre Card), alongside the Queensland blue card. A role that asks for "the Working with Children Check" now gets the right state's version from where the role is.
- Validity per state: 2 years (NT), 3 years (QLD, WA), 5 years (NSW, VIC, SA, TAS, ACT). Pending starts (provisional) allowed for NSW, WA, TAS, ACT and NT only.
- Fixed: Queensland blue cards were set to 5 years; they are valid for 3. Cards with a printed expiry date are unaffected.
- Passport: the state picker lists every state's paid and volunteer options.

## 0.29.1 — 2026-12-05
- QR codes fixed: printing now opens a ready-made page from the server in a new tab (the old one got stuck on phones, where the portal pauses once a new tab opens). Each piece of equipment's panel also shows its QR code on screen, ready to scan.
- Checklist editor: questions and their settings use the full width of the panel.

## 0.29.0 — 2026-12-05
**Inspections, second round**
- **QR codes**: each piece of equipment has one. "QR codes" prints them (six to an A4 page) to stick on the equipment. Staff scan with their phone camera and go straight to the check (after signing in if needed); the inspection is marked "scanned at the equipment".
- **More question types**: readings with a safe range (e.g. free chlorine 1–3 mg/L, pH 7.2–7.8), multiple choice (chosen answers flag), a required photo, an expiry date (flags if expired or within a set number of days), as well as Yes/No and written answers. Staff see live as they answer whether something will be flagged.
- **Ready-made checklists**: Defibrillator (AED), First aid kit, Pool water test, Spinal board, Oxygen resuscitation kit, Rescue equipment, Fire extinguisher, Chemical store. Questions can be reordered.
- **Due-by times** for daily checks (e.g. by 6am): staff are reminded 30 minutes before; if it isn't done, staff and admins are told it's overdue. (A new 15-minute scheduled job; each alert goes once a day.)
- **Out of service**: staff can take equipment out of service when they find a problem, and admins can take it out or put it back. Staff see a warning not to use it and its check is paused; marking the problem fixed can put it back in service.
- **Inspection log PDF**: every inspection and missed check for a period (presets or dates), per piece of equipment or for all of it, with results, notes, fixes and scans. For councils, insurers and pool safety audits.

## 0.28.1 — 2026-12-05
- Passport Home: the notification bell is bigger again (52px, close to the photo's size).

## 0.28.0 — 2026-12-05
- Passport Home has an **Organisation** tab (between Status and Digital ID, with a count): for each organisation, what's pending there (equipment checks to do, documents to read and confirm), your roles, and links to all checks, documents and your link.
- Organisation portal: each person's page has **Compliance work**: a **Site inspections** on/off switch, their equipment checks (due or done) and which documents they have or haven't read.
- Members: select people → **Site inspections…** → switch on or off for all of them. People with it off show "inspections off". Switched off, a person gets no equipment checks (on by default).

## 0.27.1 — 2026-12-05
- Passport Home: the shield button for SportsVIA staff is gone (the Control Centre is on Me); your name is bigger and the photo larger; the bell is smaller (still easy to tap).

## 0.27.0 — 2026-12-05
**Policies and documents** (for the pilot; later to sit in plans and access levels):
- Organisation portal → **Compliance → Documents**: upload policies, procedures, forms and guides (PDF, Word, Excel, PowerPoint, images or text, up to 10 MB), with a title, type, short description, place, who sees it (roles, or everyone with a role there), an optional review date, and "Ask staff to confirm they've read it".
- Each document shows how many have confirmed and who hasn't yet. Uploading a new version asks everyone to read it again. Staff are notified of new must-read documents and new versions.
- Passport: **Policies and documents** on Home (with how many to read), a "To read" list, then everything by type; open the file and tick "I've read and understood this" to confirm.

The organisation portal menu now has a **Compliance** group (Inspections, Documents, Reports); on phones it's a button on the bottom bar.

## 0.26.0 — 2026-12-05
**Site inspections** (for the pilot; later to sit in a plan above Basic):
- Organisation portal → **Inspections** (under Home): add equipment with a photo, place, where exactly, how often it's checked (daily, weekly or monthly), who checks it (roles, named people, or everyone with a role there) and a checklist (Yes/No questions with the right answer, and written answers). Starter questions are filled in.
- Staff responsible see **Equipment checks** on their passport Home (with a count), answer the checklist, add a note and optional photo, and submit. A wrong answer is marked as it's tapped and needs a note. One person doing a check covers it for everyone that period.
- A wrong answer **flags the inspection**: the organisation's admins for that place get a notification, it appears in "Problems to fix" and on the Overview To do, and an admin marks it fixed with a note. Checks nobody did last period show as "Missed last time".
- Inspections page: checked this period, problems, missed, still due; equipment cards with status orbs; each piece of equipment's checklist and history; every inspection's answers, note and photo.
- 7am each day, staff get one notification listing the checks due (daily ones every day, weekly on Mondays, monthly on the 1st).

## 0.25.1 — 2026-12-05
- The orb logo no longer has the white oval highlight: sign-in screen, favicon, app icons (home screen, Apple, maskable), email header, ID-check page and the report PDFs.

## 0.25.0 — 2026-12-05
**Self-serve sign-up goes live** (merged from the `trial-and-plans` branch, first built as "v0.20.0"; its database change is now migration 0025):
- `/start/`: sign in, name the organisation and start a 14-day free trial of the Basic plan for up to 20 people (linked or invited). No card. One running trial per person. In pilot mode only pilot and admin emails can sign up.
- Plans page (`/start/#/plan?org=…`): days left, people linked with a role, monthly or yearly prices with an estimate. Basic can be chosen now (SportsVIA arranges billing); Plus and Pro are coming soon; Enterprise is "talk to us".
- Download and leave: one .zip of everything; leaving makes the portal read-only for 30 days, then it closes. A trial that ends without a plan is also read-only for 30 days, then closes. Closing ends everyone's link; passports are untouched.
- Trial reminders to owners at 7 days, 2 days and when it ends. Trial and read-only bars in the portal. Organisations set up by SportsVIA (GSA, the demo) are unaffected.
- Prices are placeholders in `src/plans.js` (Basic $3.00 per member a month, $2.50 yearly, minimum $30 a month, plus GST).

**Subscription page** (Setup → Subscription, owners and admins): your plan (free trial, active plan, read-only, or "Managed by SportsVIA"), people you're charged for, trial places used, the estimated monthly cost, billing and payment (payment method and billing contact/ABN marked "Soon"), invoices (coming with online billing), "Download all data" and, for owners on a trial, "Leave SportsVIA".

Also: words are centred on every button; the (i) beside the organisation's orb sits clear of the orb, like the passport.

## 0.24.3 — 2026-12-05
- Organisation portal: light/dark mode moved from the button beside the name to an "Appearance" section on the Branding page (people who aren't admins see it as an "Appearance" page under Setup).
- Phones: more space between the menu card and each page's title.

## 0.24.2 — 2026-12-05
- Phones: no more sideways tabs under the search box. Home shows Role check, Notifications and Expiring as buttons below the orb; Members has a Blue Cards button; the Setup button opens a page listing Structure, Roles, Training, Reminders, Branding and the Setup guide.

## 0.24.1 — 2026-12-05
- Reports page tidied: "Recent reports" replaced by a small "Report history" button (opens a side panel). The compliance report card is a compact row (orb, title, % compliant) with left-aligned text and even spacing on phones.

## 0.24.0 — 2026-12-05
- Organisation portal menu in five groups: Home (Overview, Role check, Notifications, Expiring), Approvals, People (Members, Blue Cards), Reports and Setup (Structure, Roles, Training, Reminders, Branding). On phones it's a bar along the bottom, with the group's pages as tabs at the top; the approvals count shows on the bar.
- Search (press / on a computer): finds people, roles, places and pages, with each person's orb and roles. Choosing a place opens Members filtered to that place.
- "By place" on Overview: an orb and % compliant for each site, sport and club, worst first. Tap one to see its people.
- Review from To do: "Review" opens the person's waiting qualifications in a side sheet, to approve or reply without leaving Overview.
- Light mode for the organisation portal and the Control Centre (sun/moon button beside the name). It shares the setting with the passport on that device, and organisation brand colours are adjusted to stay readable.

## 0.23.0 — 2026-12-04
- Reports page redesigned: the compliance report is up front with the organisation's orb and percentage, then cards for the evidence pack, expiry outlook and member list, a "Recent reports" list (who made what, when), and the evidence pack builder below.
- Both PDFs (compliance report and evidence pack) now have the SportsVIA look: a dark green header with the orb and wordmark, lime accents, rounded summary cards, orbs for every status and page numbers on every page.
- Organisation status in the menu is now a large coloured card (orb, status, % compliant and how many need action) instead of a small line.

## v0.22.0 · 4 December 2026
**The orb in the organisation portal**
- **Overview** leads with the organisation's orb: its colour shows overall status, with the % compliant inside and the explanation beside it. An (i) opens "What the orb's colours mean", worded for organisations.
- Small orbs replace the status pills and dots everywhere else: the menu, the To do list, Members (each person and each role), person pages and Role check.
- The colours mean the same as on the passport: green compliant, amber partly compliant or due soon, red non-compliant, purple waiting on SportsVIA, grey nothing yet.

## v0.21.0 · 4 December 2026
**Reaching people who don't have a passport yet**
- **Invite links**: every invitation has its own secret link. After inviting someone, the portal shows it with Copy, Share, Text message and Email buttons, and a ready-written message. Opening an invited person (Members) shows it again. Spreadsheet invites can download everyone's links as a spreadsheet.
- **Welcome page** the link opens: who invited them and for which roles, what SportsVIA is (free passport, checked for you, live Digital ID, private), and "Set up my passport" with their email filled in. Their name is filled in from the invitation, and the invitation pops up once they're in.
- **Pilot sign-in**: someone invited by an organisation can now sign in from their invite link, without being added to the pilot list. It only works for the address that was invited.
- **New invitation email**, ready for when email is switched on: who invited them and for which roles, three steps to get started, a "Set up my passport" button (their invite link), what SportsVIA is, and a privacy note.

## v0.20.1 · 4 December 2026
- **My qualifications**: an "Add a qualification" button under your list, with a note that you can add all your qualifications and organisations only see the ones their roles need.

## v0.20.0 · 4 December 2026
- **Profile photo**: tap your initials on Me (with the small camera badge) to take or choose a photo, change it, or remove it. It's cropped to a square and made small before uploading.
- Your photo shows on Home, on Me, on your Digital ID card and on the page someone sees when they scan your Digital ID, so they can check it's really you. Closing your account deletes it.
- Browsers with their own forced dark mode (such as Samsung Internet) are now told the app is already dark, to stop them recolouring buttons.

## v0.19.4 · 4 December 2026
- The (i) sits closer to the orb (just off its top right, not touching).
- **The line under the orb** is now a single line that matches the orb's state:
  - Nothing added yet: "Welcome to your SportsVIA Passport".
  - Not linked to an organisation: all current, something expires soon, something has expired, or SportsVIA is checking.
  - Linked to an organisation: waiting for a role, compliant for every role, compliant with renewals due soon, nothing to do while waiting on others, compliant for some roles, or "Tap the orb to see what to fix".

## v0.19.3 · 4 December 2026
- The status circle on Home is now called **the orb** in explainers ("What the orb's colours mean", "Tap the orb…").
- The (i) is smaller and sits just outside the orb, not touching it. It's still easy to tap.

## v0.19.2 · 4 December 2026
- **Home**: a small (i) on the top right of the status circle opens "What the colours mean": green (compliant), amber (partly compliant or renew soon), red (non-compliant), purple (being checked, nothing for you to do) and grey (get started).
- **Me**: more breathing room. Sections are spaced further apart, cards have a little more padding, and the settings switches have a clear title with smaller grey text underneath.

## v0.19.1 · 4 December 2026
- **Me**: your email and mobile now sit in the top card with an **Edit** button. Editing swaps that card for the form in place (first name, last name, mobile; email shown as read-only, since it's how you sign in). The separate "Your details" section is gone.

## v0.19.0 · 4 December 2026
**The SportsVIA orb is the logo** (direction 1): the lime status circle with a tick.
- Used as the app icon on phones' home screens (iPhone and Android), the browser tab icon, on the sign-in screen, on the Digital ID card, for "Powered by SportsVIA" in organisation portals, in the Control Centre, on the public ID-check page and at the top of emails.
- The two v0.18.1 changes (initials open Me; stop the browser's own dark mode recolouring the app) actually ship in this release: the v0.18.1 release only changed its version number.
- If the app is already on someone's home screen, the new icon may take a while to appear, or need the app removing and adding again; phones cache these icons.

## v0.18.1 · 4 December 2026
- Tapping your initials at the top of Home opens your details (Me).
- Fixed: on some Android phones the browser's own "dark mode" was recolouring the app (dark circle, green text on red buttons) since v0.18.0. The app tells the browser which theme it's showing again.

## v0.18.0 · 4 December 2026
- **Light mode** for the passport app: Me → Appearance → Dark mode switch. It's saved on the device and applied before the app draws, so there's no flash. Status colours (green, amber, red, purple) stay the same; links and status text are darker so they're readable on the light background. Dark stays the default.

## v0.17.0 · 4 December 2026
**Control Centre: oversight and support**
- **Today** (the new opening page): queue size and oldest wait, submissions people need to start work, Blue Card notices, requests, typical time to check this week compared with last week, platform counts and recent activity.
- **People lookup**: search by name, email or SportsVIA ID. Each person's page shows their organisations and compliance, every qualification with its status, reviewer and files, portal access, emails and activity. Looking someone up is recorded.
- **Organisation pages**: compliance, people linked and invited, what's waiting for them to approve, setup progress, their team, each person's status and what's missing, and activity.
- **Support view**: "Open their portal" shows any organisation's portal exactly as its owners see it, but read-only. A gold bar says it's a SportsVIA support view, changes are blocked, and opening it is recorded.
- **Queue**: submissions someone needs to start work are tagged "Needed to work" and come first, with a filter for them.
- **Undo**: after Verify, Provisional or Not accepted, you have 6 seconds to undo (button or U). Nothing is sent until then. The Blue Card validity-checker tick is checked before the decision.

**Passport**
- **Invitations pop up straight away**, even with the app already open (it checks every 20 seconds, and whenever you come back to it). Accept, decline or decide later right there. Each invitation is also in the bell. People invited before they had an account get the notification when they first sign in.
- Fixed: a notification's own colour was sometimes overridden.

## v0.16.3 · 4 December 2026
- The staff portal is now just **Control Centre**.

## v0.16.2 · 4 December 2026
- The SportsVIA staff portal is now called **VIA Control Centre** (it was "God portal"), on the Me button, the portal itself and its exit button.

## v0.16.1 · 4 December 2026
- **God portal button** on Me, above the organisation portals, under "SportsVIA staff". It's gold so it stands apart, and only SportsVIA admins see it. The admin portal is now called the God portal ("SportsVIA staff only").

## v0.16.0 · 4 December 2026
**SportsVIA admin portal** at /admin/, replacing the single long admin page in the passport app. It has the same desktop layout as the organisation portal and works on phones.
- **Verification queue**: the list of submissions on the left and the one you're reviewing on the right. On a phone, the list opens one at a time.
  - Filters: All, Blue Cards, Updates, Read differs, Over 2 days.
  - Tags on each submission: Blue Card, Update, Read differs, Tried before, No file.
  - The review shows the document large (tap to open larger, crop or rotate), and what they entered beside what was read from the photo, with matches ticked and differences crossed. You can correct dates in place.
  - It also shows the person's organisations, the certificate an update replaces, and earlier attempts that weren't accepted with the reasons given.
  - Standard replies, then Not accepted, Provisional and Verify buttons that stay on screen. After a decision it moves straight to the next one.
  - Keyboard: J and K for next and previous, V to verify.
- **Other pages**: Blue Card notices, Qualification requests, Organisations (list, new organisation, give access) and System (demo, pilot testers, emails). Links to the qualification list editor and the demo.
- Two-step sign-in still happens in the passport app first. The admin button there now opens the portal.

## v0.15.1 · 4 December 2026
- **The compliance report now downloads as a PDF.** It used to open as a printable page in a new tab, which phones and the installed app often blocked. SportsVIA now builds the PDF itself: a summary, compliance by role, each person's required qualifications and the Blue Card register, with page numbers. It's recorded with who made it.

## v0.15.0 · 4 December 2026
The organisation portal is easier to run day to day.
- **To-do list on Overview**: one list of what needs doing, most urgent first. It covers suspended or cancelled Blue Cards, approvals, Blue Cards to link, people who aren't compliant, qualifications expiring in 30 days, invitations not accepted after a week, and a missing address. Each line has its own button (Review, Remind, Open, Blue Cards).
- **A page for each person**: tap anyone to see their contact details, when they joined, their roles with each requirement, qualifications shared with you and reminder history. You can approve their qualifications right there, send a reminder, add or end a role, or remove them.
- **Compliance report** (Reports page): a dated report by role and by person, with the Blue Card register (card number, expiry, linked date, checked date). Print it or save it as a PDF for a council, insurer or Blue Card audit, or download the spreadsheet. Each report is recorded with who made it. Owners can have it emailed on the 1st of each month; until email is on, it arrives in Notifications.
- **Several people at once** (Members): tick people to send reminders, add a role, end a role or remove them.
- **Phones**: tighter Overview, requirement rows that wrap properly, and fixes to cramped headers on Structure, Approvals and the person page.

## v0.14.1 · 4 December 2026
- **Two-step sign-in for SportsVIA admins is back on.** Admin access needs a 6-digit code from an authenticator app each sign-in.
- If the server's ID_SECRET setting is missing or too short (the likely reason setup failed before), admins are no longer locked out: they keep access and the Verification queue shows a red warning explaining how to fix it.

## v0.14.0 · 4 December 2026
Adding a qualification is clearer, and you can update one with a new certificate.
- **New add screen** in two numbered steps: attach your certificate (Take a photo, Choose a photo or Attach a file), then check the details. A checklist shows what's still needed, and Submit stays off until it's done.
- **Required:** a file for every qualification, the date obtained, and the card number for a Working with Children Check.
- **Expiry fills in** from the date obtained for qualifications with a set life (e.g. CPR: 1 year). A printed expiry read from the photo wins, and you can change it.
- **Responsibility notice:** SportsVIA checks uploads, but people are responsible for entering correct information and for their own compliance.
- **Update with a new certificate** on any checked qualification. The current one keeps counting until the new one is checked; then the new one becomes current and the old one moves to "Previous certificates".
- **Standard replies** for SportsVIA reviewers (e.g. "No file is attached") and for organisations marking something "Not approved". Tap to add to the note.
- **Fixed:** the Privacy Policy link opened the app instead of the policy (offline support was catching every page).

## v0.13.3 – 4 December 2026
- Removed the organisation switcher from the organisation portal. To change
  organisation, go back to your passport and tap that organisation's button
  on Me.

## v0.13.2 – 4 December 2026
- **The status circle on Home is tappable.** With no qualifications yet it
  opens "Add a qualification"; after that it opens My qualifications (and
  says "Tap for details").

## v0.13.1 – 4 December 2026
- **One portal button per organisation** on Me, each with its logo (or
  initials in its colour) and your access there. Tapping one opens that
  organisation's portal directly.

## v0.13 – 4 December 2026
Places and states.
- **Addresses** for the organisation and every site, sport and club (street,
  suburb, postcode, state; the state fills in from the postcode). A part's
  state is its own address, or the nearest part above it, or the
  organisation's address. The Structure page shows each part's state and where
  it comes from, and asks for the organisation's address if it's missing.
- **State versions of qualifications ("families").** A role can ask for
  "Working with Children Check (paid)" and the place picks the version: a
  Queensland Blue Card at a QLD pool, the NSW check at a NSW club. People with
  roles in two states need each state's check. If SportsVIA doesn't have that
  state's version yet, the requirement says so ("not on SportsVIA yet").
  Existing roles that asked for the QLD Blue Card now ask for the family, so
  nothing changes for Queensland places. Templates and the demo use families.
- **Valid in:** any qualification can be limited to certain states. A card
  that isn't valid where the role is doesn't count ("only valid in QLD; this
  role is in NSW").
- **Qualification editor:** "Valid in" (ticks per state; none = national) and
  "State version of" (pick a group or start a new one).
- **Role editor:** families appear as one choice: "Working with Children
  Check (paid) · right state for where the role is".
- **Setup guide** (organisation portal, from Overview or Structure): 1. your
  address, 2. sites, sports and clubs with addresses, 3. roles from templates,
  4. invite people. Shows what's done. New organisations start here, and
  Overview reminds admins to add an address if it's missing.

## v0.12.3 – 4 December 2026
- **"Get the app" instructions:** a card on Home (dismissible) and an item on
  Me open step-by-step instructions for adding SportsVIA to the home screen,
  picked for the device (iPhone/iPad, Android, Samsung Internet, computer),
  with links to the others. Where the browser allows it (Chrome, Edge,
  Samsung on Android and computers) there's a one-tap Install button. Hidden
  once it's installed.
- Two-step setup now shows an error message instead of doing nothing.
- v0.12.2: two-step sign-in for SportsVIA admins temporarily off
  (`ADMIN_TWO_STEP = "off"` in wrangler.toml).

## v0.12.1 – 4 December 2026
- **You can't change or remove your own organisation access any more.** An
  owner could make themselves admin of one club and lose access to the rest
  of the organisation. Another owner or admin now has to make the change. Your
  own row on the Structure page shows "You". Owners can't be moved to one part
  of the organisation by anyone.
- SportsVIA can still restore access (Verification queue › Give someone access
  to an organisation account), which also resets them to the whole organisation.

## v0.12 – 4 December 2026
- **Qualification list editor** (SportsVIA admins, Verification queue ›
  Qualification list): add, edit, retire and bring back qualifications without
  a code change: name, category, unit code, how it expires, what to upload,
  approved providers, provisional acceptance, and whether it's a Working with
  Children Check for a state (new states appear under "Choose your state"
  straight away). Retiring is blocked while a role still needs it.
  Organisation requests: "Add to the list" creates the qualification, marks
  the request added and tells the organisation in its Notifications.
- **Demo organisation** (Sunny Days Swim School): 15 made-up people covering
  compliant, due soon, expired, Blue Card not linked, Blue Card suspended,
  waiting on SportsVIA, waiting for approval, missing, volunteer, provisional
  and invited. "Reset demo" rebuilds it; you become its owner. Demo people
  can't sign in and are never emailed (no email is ever sent to a .invalid
  address), and the demo is left out of daily reminders.
- **Install as an app, works without signal:** the passport opens offline
  with a "No signal" note and the time it was last updated. The Digital ID
  says plainly it isn't a live check until there's signal again (a live code
  has to come from SportsVIA). Signing out clears the saved copy.
- **Expiry outlook** (organisation portal › Expiring): already expired, next
  30 days, 31–60, 61–90, with export.
- **Export to a spreadsheet** (Members › Export): one row per person, role
  and requirement, with status and expiry. Opens in Excel or Google Sheets.
- **Approve several at once** (Approvals): tick cards or Select all, then
  Approve selected. Warns if Blue Cards aren't ticked as linked.
- **More role templates:** swimming club, tennis club, gym or fitness
  centre, and school holiday program.
- **Download my data / Close my account** (Me › Your data): a zip with your
  details, qualifications, organisations, roles, notifications, activity and
  uploaded documents. Closing deletes your passport and anything no
  organisation has reviewed, ends your organisation links and signs you out;
  organisations keep what they reviewed. The only owner of an organisation
  can't close their account until someone else is an owner.

## v0.11 – 4 December 2026
- **Notifications (the bell).** Staff app: a bell on Home with a count. It
  shows expiry reminders, invitations, SportsVIA's decisions, the
  organisation's approvals, and Blue Card notices recorded about you.
  Organisation portal: a Notifications page (admin summaries, Blue Card
  alerts). Every email to a person is also a notification, so reminders work
  now, before email is switched on. Staff who turn email reminders off still
  get them in the app; the organisation's history shows "In app only".
- **Role check.** When someone from an organisation scans a Digital ID with
  their phone's camera while signed in, the page starts with a Role check for
  their organisation: compliant or not for the roles they look after, and why
  (e.g. "CPR Certificate: not provided", "not linked in the Blue Card portal").
  Shows "Not linked" if the person isn't with that organisation. New Role check
  page in the portal explains this and lets you look someone up by name, email
  or SportsVIA ID. Worded for staff and volunteers.
- **"Waiting on others" for staff.** If the only things stopping someone are
  the organisation's approval, Blue Card linking or SportsVIA's check, the
  passport shows a blue "Waiting on others" with "Nothing for you to do",
  the role shows "Linking pending" or "Pending", and those items move to a
  "Waiting on others" list instead of "Needs attention".

## v0.10 – 4 December 2026
Queensland Blue Cards.
- **Blue Cards page** (organisation portal): everyone whose roles need a QLD
  Blue Card, with card number, expiry and status: Linked, Not linked yet,
  Suspended or Cancelled. Includes people who've left but are still linked
  ("Remember to de-link"), and the history of notices.
- **Linking:** a Blue Card only counts as compliant once the organisation marks
  the person as linked in the Blue Card Services Organisation Portal (No card.
  No link. No start.). Mark as linked from the Blue Cards page, or tick "I've
  linked them" when approving the card. Removing someone reminds you to de-link.
- **Suspension/cancellation notices:** organisation admins record a notice from
  Blue Card Services. The person is non-compliant at that organisation straight
  away; the organisation's admins who look after them and SportsVIA are emailed.
  Suspensions can be closed when Blue Card Services ends them; cancellations
  only if recorded by mistake. Seen only by that organisation's admins,
  SportsVIA and the card holder.
- **SportsVIA reviewers** must tick "I checked this card on the Blue Card
  Services validity checker" to verify a QLD Blue Card. Organisations see when
  it was checked. Open notices show at the top of the verification queue.
- **"What's the Blue Card portal?"** pop-up explains the portal, why linking is
  required in Queensland, and how SportsVIA fits in, with links to the portal,
  qld.gov.au and the validity checker.
- **Working with Children Check by state:** staff choose the state that issued
  their check. Queensland (Blue Card, paid or volunteer) is available; other
  states are listed as coming soon.
- **Fixed:** the organisation Approvals page showed "ap.find is not a function"
  since v0.8.2.
- Privacy policy: Blue Card notices and links, and document-view history.

## v0.9 – 4 December 2026
Security.
- **Two-step sign-in for SportsVIA admins.** Admin powers (verification queue,
  seeing everyone's documents, cropping) only switch on after a 6-digit code
  from an authenticator app, once per sign-in. First time: scan a QR code and
  save 10 one-time recovery codes. The secret is stored encrypted. Six wrong
  codes in 15 minutes locks attempts for 15 minutes.
- **Document views are recorded.** When an organisation or SportsVIA opens
  someone's document, it's logged and shown in that qualification's history
  for the owner ("Document viewed by Genesis Sport & Aquatics").
- **Sign-in limits:** 5 links per email address per 15 minutes and 30 per
  network per hour.
- **Organisation portal:** a clear "Exit organisation view · Go back to my
  passport" button, now also shown on phones (top of the page).

## v0.8.3 – 4 December 2026
- **"Waiting on SportsVIA" is its own state in the organisation portal.** When
  the organisation has approved everything and only SportsVIA's check is left,
  the person shows as **SportsVIA checking** (blue) instead of red
  Non-compliant, with "Nothing for you to do" in their details. They still
  don't count as compliant until the check is done.
  - Overview: a separate tile and a "Being checked by SportsVIA" list; the
    banner turns blue when that's the only thing outstanding.
  - Members: new "Being checked by SportsVIA" filter; requirement lines say
    "you approved · SportsVIA is double-checking".
  - Structure: counts people waiting on SportsVIA separately.

## v0.8.2 – 4 December 2026
- **Evidence opens in a pop-up** (staff app, review queue, organisation
  approvals) with a close button, instead of taking over the page. Tap outside
  or press Esc to close; "Open full size" is still there for zooming.
- **Crop and rotate photos:** staff can crop before uploading, and while a
  submission is waiting to be checked. SportsVIA reviewers can crop any time.
  The cropped copy replaces what organisations and reports see; the original
  upload is kept for the audit trail.
- Review queue shows photo thumbnails with their file size.

## v0.8.1 – 4 December 2026
- **Ending a role takes effect straight away.** Before, a role ended today
  still showed (and still counted) until the next day.

## v0.8 – 4 December 2026
Less typing for organisations and for SportsVIA.
- **Invite from a spreadsheet** (organisation portal › Members): download the
  template, then upload a CSV or paste cells straight from Excel or Google
  Sheets. Columns: Email, Name, Role, Place (several roles separated by `;`).
  A preview checks every row first: bad emails, duplicates, unknown roles or
  places, and places outside a site admin's part. People already linked get
  the roles added; people already invited are skipped. Up to 500 at a time,
  in a fixed handful of database queries.
- **Names on invitations:** organisations can type a name when inviting. It
  shows in Members until the person signs up, and fills in their welcome screen.
- **Invitation emails** go out for single and spreadsheet invites (logged in
  the email history; sent once email is switched on).
- **Reads certificate photos:** when staff add a photo, an assistant (Cloudflare
  Workers AI, Llama 3.2 Vision) reads it and fills in the empty fields — number,
  dates, provider — highlighted for the person to check. It warns if the name
  on the card doesn't match, or if the card has already expired. Limited to 25
  reads per person a day.
- **Review queue:** SportsVIA reviewers see what the assistant read and any
  differences from what the person entered (e.g. a changed card number). The
  reviewer still makes the decision.
- Privacy policy: explains photo reading and names given by organisations.

## v0.7.1 – 4 December 2026
- **Phones with dark mode on:** every page now tells the browser which colour
  scheme it's designed for (`<meta name="color-scheme">`), so browsers such as
  Samsung Internet stop repainting the app's colours (muddy greens, darkened
  colour swatches, yellow and green menu links).
- **Organisation menu:** links keep the same colour after you've visited them;
  only the page you're on is highlighted.
- **Branding preview:** removed the stray "A link" text.

## v0.7 – 4 December 2026
Reminders.
- **Automatic expiry reminders to staff** (daily at 7am Brisbane): 30, 7 and 3
  days before a qualification expires, on the day, then every 3 days until
  it's renewed while a role still needs it. One email per person per day,
  listing everything due. Paused while a renewal is waiting for a check. Staff
  can turn them off on Me (organisations can still send one).
- **Summaries for organisation admins:** expired (and optionally expiring)
  qualifications for the people each admin looks after, every day, once a week
  on a chosen day, or never. Set on the new **Reminders** page.
- **Send reminder:** in each person's details, "Remind them all" on Overview,
  and "Remind everyone who isn't compliant" on Reminders. At most one a day per
  person from the organisation.
- **Reminder history:** on the Reminders page (search and filter) and in each
  person's details: when, automatic or who sent it, what it was about, and
  whether it was sent.
- **Every email is logged.** Until email is switched on (needs a domain and a
  Resend key), emails are recorded as "Not sent yet". SportsVIA can see them
  and run the day's reminders from the Verification queue screen.
- **Faster organisation pages:** people's data is now loaded in a few bulk
  queries, so pages stay within Cloudflare's free-plan limit of 50 database
  queries per request with any number of staff (checked by a test with 40).
- **Organisation portal on phones:** the menu is a bar across the top that
  scrolls sideways instead of a panel covering the page; members show as cards.
- Fixed: database updates now handle a comment after a statement on the same
  line (previously the following statements could be skipped).

## v0.6.2 – 3 December 2026
- Badges under your name show only admin access (SportsVIA admin, organisation,
  site, sport or club admin/approver). General users see no badge.
- People with organisation access get a large **Open organisation portal**
  button near the top of Me, with their organisation's logo and the part they
  look after. It replaces the small link further down.

## v0.6.1 – 3 December 2026
- **Your access under your name** on Me: badges such as "SportsVIA admin",
  "Organisation owner · GSA", "Site admin · Kallangur Aquatic Centre" or
  "Club approver · Riverside Tennis Club". Staff without admin access see the
  roles they hold, e.g. "LTS Instructor · Kallangur Aquatic Centre › Swimming".

## v0.6 – 3 December 2026
Adding new organisations.
- **New organisation** (SportsVIA, on the Verification queue screen): enter the
  organisation's name and the owner's email. The owner can sign in straight
  away (they're added to the pilot list) and becomes the organisation's owner.
  A list shows every organisation with its members, roles and owner.
- **Starts empty, with templates:** a new organisation has no roles. Its
  Overview shows a four-step welcome (roles, branding, structure, invite). The
  Roles page offers **Start from a template**: the first template is
  **Learn to swim school** with Administration, Learn to Swim Instructor and
  Cleaner. Pick which roles to add; they can be edited like any other role.
  Templates live in `src/templates.js`.
- **Pilot testers** can now be managed in the app (Verification queue screen)
  instead of only in the app settings.

## v0.5 – 3 December 2026
Organisations can mirror how they're really run: sites, sports and clubs.
- **Structure page:** organisation admins add sites (venues), sports and clubs.
  A sport can sit under a site or directly under the organisation; a club can
  sit under a site, a sport or the organisation. Each part shows its own
  Compliant / Non-compliant status, rolled up from the people in it.
- **Admins for each part:** add a site admin, sport admin or club admin (or an
  approver) to any part. They only see the people with roles in their part and
  anything inside it, and can invite, give roles, approve, record training and
  run reports for them. They can add sports or clubs inside their part.
  Organisation admins still see everything. Roles, staff training and branding
  are set for the whole organisation.
- **Roles are given at a place:** inviting someone or adding a role asks
  "Where", e.g. LTS Instructor at Kallangur Aquatic Centre › Swimming. Members can
  be filtered by place. If you invite someone who's already linked (e.g. they
  work at another site), the role is simply added.
- Staff see where each role is held, on Home, My organisations, the Digital ID
  and the scan page.
- Sign-in page tagline: "Your sport qualifications in one place. Free."
- dippcal@gmail.com added to the pilot list.

## v0.4.4 – 3 December 2026
- **Branding colours that don't clash with status colours:** Blue, Light green,
  Light blue, Navy, Teal, Slate grey. Red, Orange and Yellow were removed because
  they looked like non-compliant / due-soon warnings. Any organisation using a
  removed colour goes back to Light green.

## v0.4.3 – 3 December 2026
- **Simpler branding colours:** organisations choose from six named colours
  (Blue, Light green, Light blue, Red, Orange, Yellow). The custom colour picker
  is gone, and the server only accepts these six. Light green is the SportsVIA
  default.

## v0.4.2 – 3 December 2026
- **"Compliant" replaces "Cleared"** everywhere: the staff app (home circle,
  role badges, Digital ID), the organisation portal and the scan page
  (COMPLIANT / NON-COMPLIANT / PARTLY COMPLIANT).
- **Bigger action buttons** (Add, Fix, Renew, View) in Needs attention and
  qualification lists: at least 44 pixels tall, easy to tap on small phones.

## v0.4.1 – 3 December 2026
- **GCC Annual Compliance Update** is now GSA staff training instead of a formal
  qualification. GSA records completions on the Training page (current for 1
  year, as before). Staff no longer upload it and SportsVIA no longer checks it.
  Any uploads still waiting for a check were withdrawn. Records already checked
  and approved still count.

## v0.4 – 3 December 2026
Three kinds of requirement: qualifications, staff training and desirable items.
- **Qualifications** stay formal industry qualifications on the SportsVIA list,
  checked by SportsVIA.
- **Staff training (new):** each organisation creates its own training (name,
  description, how long it stays current) on a new **Training** page, and adds
  it to roles like any qualification. Completions are recorded by the
  organisation: pick a date, tick people (or "Select everyone who needs it"),
  add a note, and record for everyone at once. It counts straight away with no
  SportsVIA check, because the organisation is the source. Mistakes can be
  undone. Training can be archived once no role uses it. Staff can't upload
  training; their passport shows "Recorded by <organisation>", and it appears
  in its own section on the Digital ID and scan page, not under "Verified by
  SportsVIA". Training isn't sent to Approvals.
- **Desirable (was "Desired"):** never affects compliance. Staff see a
  "Desirable for your roles" section with an Add button. The organisation sees
  desirable items in each person's role, marked "doesn't affect compliance",
  and sees them when the person has them.

## v0.3.1 – 3 December 2026
- **My organisations** (staff app) shows each organisation's logo, name, the
  date you linked, and a stripe in its brand colour. The "My organisations" row
  on Me shows their logos too.

## v0.3 – 3 December 2026
Organisations make the portal their own.
- **Branding:** owners and admins choose an accent colour and upload a logo (PNG, JPEG or WebP; SVG refused for safety).
  The portal uses the organisation's logo, name and colour, with "Powered by
  SportsVIA" at the bottom. Text colours are adjusted automatically so they stay
  readable. Compliance colours never change. The logo also appears on staff
  passports, invitations and the Digital ID scan page.
- **Compliant / Non-compliant:** a large banner on Overview (with % cleared), a
  chip under the organisation's name on every page, and a Compliance column in
  Members. The organisation is compliant when everyone holding a role is
  cleared for it.
- **Roles:** organisations create, edit, archive and restore their own roles.
  Each qualification is Required or Desired, can allow 30 days after starting,
  or can be "any one of" several. Qualifications can only come from the
  SportsVIA list. A role can't be archived while someone holds it.
- **Qualification requests:** if something's missing, organisations request it
  from SportsVIA and see the status (With SportsVIA / Added / Declined). SportsVIA
  sees and answers requests on the Verification queue screen.
- **Staff see why:** when an organisation marks a qualification "not approved",
  the staff app shows the organisation's note and a Fix button instead of
  "Missing".

## v0.2 – 3 December 2026
Organisation app is usable end to end.
- **Overview:** counts of cleared, not cleared, waiting for approval and
  pending invitations, plus who isn't cleared and why, and what's due soon.
- **Members:** search and filter; invite by email with roles (searchable by
  department); open a person to see each role's requirements, the
  qualifications shared with you, add or end roles, cancel invitations or
  remove someone (records kept for 7 years).
- **Approvals:** a queue of qualifications waiting for your approval, with the
  details, the evidence photos and SportsVIA's status. Approve, or mark as not
  approved with a note the person sees. A Decided tab lets you change a decision.
- **Pilot sign-in:** `AUTH_MODE = "pilot"` shows the sign-in link on screen only
  for addresses in `PILOT_EMAILS` or `ADMIN_EMAILS`. Everyone else is told the
  pilot is invite-only. The live app now runs in pilot mode.
- Endorsement wording no longer names a specific licence.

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
