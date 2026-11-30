# WeLingo Physical Device & Audio Hardware Testing Checklist

> **Status note:** Automated unit, billing, API, worker, and multi-context Playwright Scenarios A–D run in headless Chromium. Physical smartphone, earphone, Bluetooth, and cellular network tests below must be executed manually on real hardware.

## 1. Scenario A — Kariakoo Shopping (Two Physical Phones)
- [ ] **Phone A (Registered/returning user, English):** Open WeLingo -> tap **Start a conversation** -> confirm large QR code (`Let's talk. Scan to start talking.`) appears in one tap with zero forms.
- [ ] **Phone B (Guest, Kiswahili, native camera):** Scan Phone A's QR code -> opens directly in browser with zero app install and zero Google sign-in -> select **Kiswahili** -> tap **Start talking**.
- [ ] Confirm both phones immediately enter the full-screen Midnight Navy call screen with **no waiting room**, **no host approval**, and **no visible transcripts**.
- [ ] Confirm Phone A displays Phone B's name (never its own) and Phone B displays Phone A's name (never its own).
- [ ] Speak naturally without pressing any speaking button; verify automatic turn hand-off, echo cancellation, and translated voice playback in earphones.

## 2. Scenario B — Existing Registered Users
- [ ] Sign in with Google on both phones once; set preferred languages once.
- [ ] Start a conversation on Phone A and scan on Phone B -> verify existing names and languages are reused with zero extra forms.
- [ ] Attempt to open the same 1-to-1 link on Phone C -> verify server blocks unauthorized 3rd participant.

## 3. Scenario C — Group Talk via WhatsApp / SMS
- [ ] Tap **Group talk** on Phone A -> tap **Invite** -> share via **WhatsApp** and **SMS**.
- [ ] Join from 2+ phones directly without host approval; confirm overlapping avatars & connected count update automatically.
- [ ] Test removing a participant via the host's overflow menu (`•••` -> Participants).

## 4. Scenario D — Network Interruption & Earphones (iOS Safari + Android Chrome)
- [ ] Test wired earphones, AirPods, and Bluetooth earbuds.
- [ ] Toggle Airplane Mode for 5–10 seconds mid-call -> verify `Reconnecting...` appears and call restores automatically upon reconnecting without a new QR code.
- [ ] Verify single tap unlocks iOS Safari audio autoplay (`Tap to hear audio` if prompted).
