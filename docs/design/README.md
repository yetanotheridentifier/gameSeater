# Design

Copies of the design work kept on claude.ai. Those stay the working versions; refresh these copies when a design changes.

- [Requirements and architecture](../requirements.md) · [source](https://claude.ai/artifact/Xpgncy5RrkGggN9RAtsTdv)
- [Screens and navigation](../screens.md) · [source](https://claude.ai/artifact/1bNGx7RuUAGGswioRZbcjy)
- [Design system](design-system.md) and [tokens.json](tokens.json) · [source](https://claude.ai/artifact/1WiWNVzJBMa1GbLbC3axEC)
- [Clickable prototype](https://claude.ai/artifact/BHv8se69Gmovz7JqpDewmR)

Each screen below has a PNG (390 × 844 at 2x) and a static HTML file you can open in a browser. Links between the HTML files follow the prototype. Screens marked "Later" are out of MVP scope (#45).


## Onboarding and Me

| Screen | Files |
|---|---|
| S1 Welcome | [png](screens/onboarding/Main.png) · [html](screens/onboarding/Main.html) |
| S1 Name already in group | [png](screens/onboarding/DuplicateName.png) · [html](screens/onboarding/DuplicateName.html) |
| Later: S2 Recovery code | [png](screens/onboarding/RecoveryCode.png) · [html](screens/onboarding/RecoveryCode.html) |
| Later: S3 Restore | [png](screens/onboarding/Restore.png) · [html](screens/onboarding/Restore.html) |
| S15 Me | [png](screens/onboarding/Me.png) · [html](screens/onboarding/Me.html) |
| S15 Rename | [png](screens/onboarding/Rename.png) · [html](screens/onboarding/Rename.html) |
| S15 Delete me | [png](screens/onboarding/DeleteMe.png) · [html](screens/onboarding/DeleteMe.html) |

## Groups

| Screen | Files |
|---|---|
| S12 My groups | [png](screens/groups/Main.png) · [html](screens/groups/Main.html) |
| S14 Create group | [png](screens/groups/CreateGroup.png) · [html](screens/groups/CreateGroup.html) |
| S14 Code not accepted | [png](screens/groups/CreateGroupError.png) · [html](screens/groups/CreateGroupError.html) |
| S13 Group (member) | [png](screens/groups/GroupDetail.png) · [html](screens/groups/GroupDetail.html) |
| S13 Group (admin) | [png](screens/groups/GroupDetailAdmin.png) · [html](screens/groups/GroupDetailAdmin.html) |
| S13 Member actions | [png](screens/groups/MemberActions.png) · [html](screens/groups/MemberActions.html) |
| S13 New invite link | [png](screens/groups/RotateLink.png) · [html](screens/groups/RotateLink.html) |
| S13 Leave group | [png](screens/groups/LeaveGroup.png) · [html](screens/groups/LeaveGroup.html) |
| S4 Join | [png](screens/groups/Join.png) · [html](screens/groups/Join.html) |
| S16 Invite link not available | [png](screens/groups/LinkNotAvailable.png) · [html](screens/groups/LinkNotAvailable.html) |

## Nights

| Screen | Files |
|---|---|
| S5 Upcoming | [png](screens/nights/Main.png) · [html](screens/nights/Main.html) |
| S5 Past | [png](screens/nights/PastNights.png) · [html](screens/nights/PastNights.html) |
| S5 None planned | [png](screens/nights/NightsEmpty.png) · [html](screens/nights/NightsEmpty.html) |
| S6 Not yet replied | [png](screens/nights/NightDetail.png) · [html](screens/nights/NightDetail.html) |
| S6 Replied maybe | [png](screens/nights/NightDetailMaybe.png) · [html](screens/nights/NightDetailMaybe.html) |
| S6 Organiser | [png](screens/nights/NightDetailOrganiser.png) · [html](screens/nights/NightDetailOrganiser.html) |
| S6 Locked, plan published | [png](screens/nights/NightLocked.png) · [html](screens/nights/NightLocked.html) |
| S6 Cancelled | [png](screens/nights/NightCancelled.png) · [html](screens/nights/NightCancelled.html) |
| S6 Who's coming | [png](screens/nights/Attendees.png) · [html](screens/nights/Attendees.html) |

## Night and game forms

| Screen | Files |
|---|---|
| S7 New night | [png](screens/forms/Main.png) · [html](screens/forms/Main.html) |
| S7 Location suggestions | [png](screens/forms/NewNightLocation.png) · [html](screens/forms/NewNightLocation.html) |
| S7 Edit night (organiser) | [png](screens/forms/EditNight.png) · [html](screens/forms/EditNight.html) |
| S7 Cancel night | [png](screens/forms/CancelNight.png) · [html](screens/forms/CancelNight.html) |
| S8 Suggest a game | [png](screens/forms/SuggestGame.png) · [html](screens/forms/SuggestGame.html) |
| S8 Already suggested | [png](screens/forms/SuggestDuplicate.png) · [html](screens/forms/SuggestDuplicate.html) |
| S8 Edit suggestion | [png](screens/forms/EditSuggestion.png) · [html](screens/forms/EditSuggestion.html) |
| S8 Withdraw | [png](screens/forms/WithdrawSuggestion.png) · [html](screens/forms/WithdrawSuggestion.html) |

## My response

| Screen | Files |
|---|---|
| S9 Ranking (Yes) | [png](screens/response/Main.png) · [html](screens/response/Main.html) |
| S9 Nothing ranked yet | [png](screens/response/RankEmpty.png) · [html](screens/response/RankEmpty.html) |
| S9 Dragging to reorder | [png](screens/response/Dragging.png) · [html](screens/response/Dragging.html) |
| S9 Row actions (no drag) | [png](screens/response/RowActions.png) · [html](screens/response/RowActions.html) |
| S9 Maybe | [png](screens/response/Maybe.png) · [html](screens/response/Maybe.html) |
| S9 Not coming | [png](screens/response/No.png) · [html](screens/response/No.html) |
| S9 Locked | [png](screens/response/Locked.png) · [html](screens/response/Locked.html) |

## Table planning

| Screen | Files |
|---|---|
| S10 Before locking | [png](screens/tables/Main.png) · [html](screens/tables/Main.html) |
| S10 Draft plan | [png](screens/tables/PlanDraft.png) · [html](screens/tables/PlanDraft.html) |
| S10 Move a player | [png](screens/tables/MovePlayer.png) · [html](screens/tables/MovePlayer.html) |
| S10 Size warnings block publish | [png](screens/tables/PlanWarning.png) · [html](screens/tables/PlanWarning.html) |
| S10 Published (organiser) | [png](screens/tables/PlanPublished.png) · [html](screens/tables/PlanPublished.html) |
| S10 Member view (Dan W) | [png](screens/tables/MemberView.png) · [html](screens/tables/MemberView.html) |
| S10 No teacher (can publish) | [png](screens/tables/PlanNoTeacher.png) · [html](screens/tables/PlanNoTeacher.html) |
| S10 Member view, no teacher | [png](screens/tables/MemberNoTeacher.png) · [html](screens/tables/MemberNoTeacher.html) |

## Find a date

Date polls come after MVP, so every screen here is "Later".

| Screen | Files |
|---|---|
| Later: S7 New night, find a date | [png](screens/forms/FindDate.png) · [html](screens/forms/FindDate.html) |
| Later: S5 Upcoming, one finding a date | [png](screens/nights/FindDateList.png) · [html](screens/nights/FindDateList.html) |
| Later: S6 Finding a date | [png](screens/nights/FindDate.png) · [html](screens/nights/FindDate.html) |
| Later: S6 Finding a date (organiser) | [png](screens/nights/FindDateOrganiser.png) · [html](screens/nights/FindDateOrganiser.html) |
| Later: S18 Your dates | [png](screens/nights/DateReply.png) · [html](screens/nights/DateReply.html) |
| Later: S19 Pick this date | [png](screens/nights/PickDate.png) · [html](screens/nights/PickDate.html) |

## Share, empty and error states

| Screen | Files |
|---|---|
| S17 Share plan | [png](screens/states/Main.png) · [html](screens/states/Main.html) |
| S17 Copied | [png](screens/states/Copied.png) · [html](screens/states/Copied.html) |
| S17 No teacher in text | [png](screens/states/ShareNoTeacher.png) · [html](screens/states/ShareNoTeacher.html) |
| S17 Updated plan | [png](screens/states/ShareUpdated.png) · [html](screens/states/ShareUpdated.html) |
| Empty: no nights | [png](screens/states/EmptyNights.png) · [html](screens/states/EmptyNights.html) |
| Empty: no games | [png](screens/states/EmptyGames.png) · [html](screens/states/EmptyGames.html) |
| Offline | [png](screens/states/Offline.png) · [html](screens/states/Offline.html) |
| Save failed | [png](screens/states/SaveFailed.png) · [html](screens/states/SaveFailed.html) |
| Link not working | [png](screens/states/NotFound.png) · [html](screens/states/NotFound.html) |
| Daily limit hit | [png](screens/states/Busy.png) · [html](screens/states/Busy.html) |
