# Build plan: People area

What is still to build for Clients and Contacts. The order is the suggested build order.

## 1. Home cards

- **Follow-ups this week**: open tasks and meetings linked to a contact or client, due within 7 days, overdue first. Each row shows who it is about, and a click opens the task.
- **Going cold**: contacts and clients with no touch for 21 days or more, oldest first. Each row has a Log contact button.
- Leave out clients that are On hold or Verloren.

## 2. Pipeline board on the Clients page

- A third view next to "By phase" and "List", and the default view.
- One column per phase, 0 to 6. On hold and Verloren are folded at the end.
- A card shows:
  - the school, its type and town;
  - the decision-maker, or an orange "no decision-maker";
  - the owners, as avatars;
  - the next linked task and its date;
  - last contact, orange after 21 days.
- Dragging a card to another column writes `fase`. It shows no dialog.
- First try to reuse dotpm's `KanbanColumn` and `KanbanCard` from `@dotpm/ui`. Write a small board only if those are too tied to tasks.

## 3. Phase checklists as tasks

- When a client moves into a phase (stepper or board), offer to create that phase's checklist items as tasks in the school's project.
- Each task gets the tag `fase/<n>` and is assigned to the owner.
- Read the items under each phase heading of `Templates/Client pipeline`, so the checklist is changed by editing the template.
- Show a "phase complete" hint on the stepper when all of the phase's tasks are done.
- **Open question:** should the markdown checklist in the existing project notes stay? Suggestion: leave existing notes alone, and create tasks only from the next phase move.

## 4. Intro chain on the contact page

- Add a Relations card: **Introduced by** (`via`), then this person, then **can introduce to** (`kan_introduceren_bij`). Every name is clickable.
- Also show who names this person as their `via`.
- Show `intro_status` as a chip.
- Add an "Ask for intro" button. It creates a task with both people in `contacten` and sets `intro_status` to Gevraagd.
- Add an **Intros lopend** filter on the Contacts page (Te vragen, Gevraagd, Beloofd).

## 5. Polish

- From phase 2 onwards, also warn when no coordinator or influencer is known.
- In Activity, show the line from the daily note that names the person.
- When a field is changed elsewhere, redraw only that field row. This replaces the "wait while a picker is open" retry on the detail pages.

## Not planned

- Sending email or calendar invites: needs outside services.
- Revenue or licence value per school: no field for it yet.

## Vault to-dos (not code)

- Add Aalter with **+ Client**, then set Klant on its meeting task.

---

*This is a temporary file. When an item is built, remove it from this file. Delete the file when it is empty.*
