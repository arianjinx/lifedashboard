---
version: alpha
name: Life Dashboard
description: A dark, quiet dashboard for one person's list, on a Mac and on a phone.
colors:
  primary: "#f59e0b"
  on-primary: "#1a1305"
  page: "#121315"
  inset: "#18191b"
  panel: "#1c1d1f"
  card: "#1f2022"
  line: "#303134"
  edge: "#343538"
  text: "#ededf0"
  text-light: "#d4d4d8"
  text-muted: "#9a9aa1"
  peach: "#fdba74"
  green: "#34d399"
  sky: "#7dd3fc"
  rose: "#fca5a5"
typography:
  title:
    fontFamily: LifeTitle
    fontSize: 20px
    fontWeight: 600
  strong:
    fontFamily: LifeStrong
    fontSize: 15px
    fontWeight: 600
  body:
    fontFamily: LifeText
    fontSize: 14px
  field:
    fontFamily: LifeText
    fontSize: 16px
    lineHeight: 24px
  count:
    fontFamily: LifeCode
    fontSize: 12px
rounded:
  card: 5px
  control: 7px
  dialog: 10px
  sheet: 14px
spacing:
  gap: 8px
  card-gap: 16px
  side-phone: 16px
  side-desktop: 64px
motion:
  menu:
    duration: 150ms
  dialog:
    duration: 200ms
  sheet:
    duration: 280ms
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
  field:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.text}"
    rounded: "{rounded.control}"
---

# Life Dashboard design

The values above are the ones in `packages/screen/view.blood`, which draws both apps. Change both together. The gate fails when a colour here is not in that file.

## Colors

Amber marks the one main action on a screen, the current choice, the caret and the place a dragged card would land. Each area has one ink for its icon only. Rose is for deleting and for what went wrong. Nothing else is coloured.

## Shapes

A dialog sits in the middle of a window. Under 600 points it is a sheet at the bottom, with Cancel and Save at its top, because the keyboard covers the bottom. A dialog taller than the window scrolls between its head and its buttons.

A control is at least 44 points high under 1000 points of width, and 26 to 36 above it. Text never overlaps: a note that does not fit gives way to a shorter one, then to nothing.

## Motion

Motion shows where something came from, and nothing else.

- A dialog fades in and rises 8 points. A sheet rises from the bottom. A menu drops 4 points from its button. The undo bar and the drag dock rise from the bottom edge. All of them fade out.
- A key press moves nothing. `App.still` says the last input was a key.
- The rectangle that selects cards follows the pointer, and cards light up at once.
- The right-click menu opens at once, as the system's does.
- Tabs, the filter, cards and numbers never move. They are used too often.
- State changes on the press. A closing dialog never takes a click.
- With reduced motion the fades stay and the movement goes. Blood does this.

A button gets lighter under the pointer and lighter again while it is pressed. An amber one gets darker when pressed.
