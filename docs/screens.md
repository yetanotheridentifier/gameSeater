# gameSeater: screens and navigation

Exported from claude.ai on 20 Dec 2026.

Information architecture for the MVP, covering ticket #8. Each screen ticket (#10 to #18) designs the screens listed here.

## Navigation model

Three bottom tabs: **Nights**, **Groups** and **Me**. Nights is the home tab, because almost every visit is about one upcoming night. Everything a player does for a night (attend, suggest, rank, see the plan) happens from that night’s detail screen, so the night is the hub and the tabs stay shallow.

- **Nights**: upcoming nights across all my groups, soonest first, with History one tap away. Tapping a night opens Night detail; organiser-only actions (edit, lock, plan) appear there only for the organiser and group admins.
- **Groups**: the groups I belong to, each with members, the invite link and admin actions; Create group sits here and asks for an owner-issued creation code.
- **Me**: my display name, deleting myself, and the privacy note.

Onboarding runs before the tabs appear, and resumes any link that brought the player in (see Deep links). Forms such as Suggest a game and Create night open as full-screen sheets over the tab, so the back gesture always returns to where the player was.

## Screen inventory

Sixteen MVP screens. IDs (S1, S2, and so on) are used in the map and the design tickets.

| ID | Screen | Area | Who sees it | Covers | Design ticket |
| --- | --- | --- | --- | --- | --- |
| S1 | Welcome and display name | Onboarding | New player | FR-ID-1, FR-ID-3 | #10 |
| S2 | Save your recovery code (after MVP, #45) | Onboarding | New player, once | FR-ID-2 | #10 |
| S3 | Restore with recovery code (after MVP, #45) | Onboarding | Returning player on a new device | FR-ID-2 | #10 |
| S4 | Join group (from invite link) | Onboarding / Groups | Anyone with a valid link | FR-GR-2 | #11 |
| S5 | Night list (upcoming, History toggle) | Nights | Members | FR-GN-5 | #12 |
| S6 | Night detail | Nights | Members of the night’s group | FR-GN-3, FR-GN-6, FR-RP-1, FR-RP-6 | #12 |
| S7 | Create or edit night | Nights (sheet) | Any member; edit for organiser and admins | FR-GN-1, FR-GN-2, FR-GN-4 | #13 |
| S8 | Suggest or edit a game | Nights (sheet) | Members; edit for the suggester; withdraw for the suggester and admins | FR-GS-1 to FR-GS-4, FR-GS-6 | #14 |
| S9 | My response: attend, rank, Can teach | Nights | Members | FR-RP-1 to FR-RP-5 | #15 |
| S10 | Table plan | Nights | Organiser and admins edit; members view once published | FR-TP-1 to FR-TP-5, FR-TP-7 | #16 |
| S11 | Export and share | Nights (sheet) | Organiser and admins | FR-TP-6 | #17 |
| S12 | My groups | Groups | Every player | FR-GR-3 | #11 |
| S13 | Group detail and admin | Groups | Members; admin actions for admins | FR-GR-4, FR-GR-5 | #11 |
| S14 | Create group (with creation code) | Groups (sheet) | Every player | FR-GR-1 | #11 |
| S15 | Me: name, privacy, delete me | Me | Every player | FR-ID-4, NFR-5 | #10 |
| S16 | Link not available | Any | Non-members and stale links | Security: 404 for non-members | #18 |

Shared states (offline, rate-limited, daily limit reached, empty lists) apply across all screens and are designed once in #18.

### Date polls (after MVP)

Finding a date (FR-DP-1 to 10) adds two screens and changes three. The designs are in `docs/design/screens/` and listed in `docs/design/README.md`. I can host (FR-DP-10) has no design of its own: it uses the Can teach box and the Best for me chip of the existing designs.

| ID | Screen | Area | Who sees it | Covers |
| --- | --- | --- | --- | --- |
| S18 | Your dates: Yes, Maybe or No per option, and Best for me; with I can host on, an I can host tick under each Yes or Maybe | Nights | Members, while the night finds a date | FR-DP-2, FR-DP-10 |
| S19 | Pick this date (with location if none yet); the date’s hosts listed under Can host, and choosing one fills the location with their name and ’s | Nights (sheet) | Organiser and admins | FR-DP-6, FR-DP-10 |

| Changed | What changes | Covers |
| --- | --- | --- |
| S5 Night list | A night finding a date shows “Find a date” and its number of options in place of the date, sorted by its earliest option; after its last option it shows under Past as “No date picked” | FR-DP-8 |
| S6 Night detail | While the night finds a date: the options with Yes, Maybe and Best for me counts, Enough marks and the viewer’s own answers, in place of the date and attendance control. The organiser and admins get Pick on each option and Edit night, but no Plan tables. With I can host on, each option also says how many can host, and the organiser and admins see who. The action bar opens S18; ranking games stays one row away (S9) | FR-DP-3, FR-DP-4, FR-DP-7, FR-DP-9, FR-DP-10 |
| S7 Create or edit night | A “Set a date” / “Find a date” switch. Find a date lists the options with Add date and remove on each, then an I can host tick box (off by default); location is optional. Edit night shows the same list and tick box while the date is open, and Cancel night as usual | FR-DP-1, FR-DP-5, FR-DP-7, FR-DP-10 |
| S9 My response | While the date is open there is no attendance control, only the ranking | FR-DP-3 |

S6 is the hub for a night finding a date, as for any night: S18 and S9 open from it, and S19 opens over it. The share link (FR-GN-6) and the deep links below work the same before and after the date is picked.

## Navigation map

*The navigation map diagram lives in the [source doc](https://claude.ai/artifact/1bNGx7RuUAGGswioRZbcjy); the [clickable prototype](https://claude.ai/artifact/BHv8se69Gmovz7JqpDewmR) shows the same routes.*

Onboarding runs once, then the tabs appear. Every night task branches from S6, and the invite link enters the Groups tab at S4. S16 (link not available) can appear from either link and is left off the map.

## Deep links

Two links leave the app: the night share link and the group invite link. A visitor with no identity always goes through onboarding first, then lands where the link pointed. A link never reveals a night or group to someone who isn’t entitled to it.

| Link | Form | Visitor | Result |
| --- | --- | --- | --- |
| Night share | `/n/<nightId>` | Member of the night’s group | S6 Night detail |
| Night share | same | Player who isn’t a member | S16: “This night isn’t available to you. Ask the organiser for the group’s invite link.” No date, place or group name shown |
| Night share | same | No identity yet | S1 and S2, then the same check as above |
| Night share | same | Night cancelled or purged | S16 for everyone, with “This night has been cancelled or is no longer available” for members |
| Group invite | `/join#g=<groupId>&c=<code>` | No identity yet | S1 and S2, then S4 Join group |
| Group invite | same | Player not yet in the group | S4: shows the group name, then Join |
| Group invite | same | Existing member | S13 Group detail, no change |
| Group invite | same | Code rotated, used or wrong | S16: “This invite link no longer works. Ask the group admin for a new one.” |
| Group invite | same | Removed member | S4 Join, if the link is still valid (removal isn’t a ban; rotate the link to keep them out) |

The invite code sits after `#`, so the browser never sends it to the server or to other sites in the Referer header; the app reads it locally and posts it in the join request body. The group name is shown on S4 only after the server has checked the code.

## Decisions

Decisions that shape the screen list.

- **Group-creation codes** are issued by Jim with a command-line script; there is no admin screen in the app.
- **The table plan is visible in the app.** Once the organiser publishes it, members see every table on S10 with their own highlighted, and S6 shows a “Your table” summary. The organiser can still export it as text (S11). FR-TP-7 moves into MVP.
- **History** is an Upcoming / Past toggle at the top of S5, not a separate screen.
- **My response (S9)** is its own full screen, opened from a “My response” button on S6.
- **Routing** uses clean paths (`/n/<id>`, `/join`), with a single-page fallback rule in Cloudflare Pages’ `_redirects`.
