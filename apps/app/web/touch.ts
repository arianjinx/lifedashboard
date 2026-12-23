const HOLD_MS = 300;
const SLOP = 8;
const EDGE = 72;
const DOCK = 88;
const EDGE_SPEED = 14;
const FRICTION = 0.95;

type Gesture = "undecided" | "scroll" | "hold";

/**
 * Blood's browser host sends touches as a mouse would, so a finger never scrolls the page.
 * This turns a finger that moves at once into scrolling, and leaves one that first holds still to drag a card.
 * It also scrolls the list while a card, or the rectangle that selects cards, is dragged near the top or the bottom.
 * `dragging` tells which: 1 is a card, whose bar of areas covers the bottom, and 2 is the rectangle.
 */
export function watchTouch(
  surface: HTMLElement | null,
  dragging: () => number
) {
  if (!surface) {
    return;
  }
  let finger: number | undefined;
  let gesture: Gesture = "undecided";
  let start = { x: 0, y: 0 };
  let last = { y: 0, time: 0 };
  let speed = 0;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let glide = 0;
  let pointer: { x: number; y: number } | undefined;
  let edge = 0;

  const scroll = (x: number, y: number, deltaY: number) =>
    surface.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        deltaY,
      })
    );

  const slide = () => {
    speed *= FRICTION;
    if (Math.abs(speed) < 0.3) {
      return;
    }
    scroll(start.x, start.y, speed);
    glide = requestAnimationFrame(slide);
  };

  const followEdge = () => {
    edge = 0;
    const kind = dragging();
    if (!(pointer && kind)) {
      return;
    }
    const { top, bottom } = surface.getBoundingClientRect();
    const above = top + EDGE - pointer.y;
    const dock = kind === 1 ? DOCK : 0;
    const below = pointer.y - (bottom - dock - EDGE);
    const depth = Math.max(above, dock && below > EDGE ? 0 : below);
    if (depth > 0) {
      const step = EDGE_SPEED * Math.min(depth / EDGE, 1);
      scroll(pointer.x, pointer.y, above > 0 ? -step : step);
    }
    edge = requestAnimationFrame(followEdge);
  };

  surface.addEventListener(
    "pointerdown",
    (event) => {
      cancelAnimationFrame(glide);
      if (
        event.pointerType !== "touch" ||
        !event.isPrimary ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      finger = event.pointerId;
      gesture = "undecided";
      start = { x: event.clientX, y: event.clientY };
      last = { y: event.clientY, time: event.timeStamp };
      speed = 0;
      hold = setTimeout(() => {
        gesture = "hold";
      }, HOLD_MS);
    },
    { capture: true }
  );

  surface.addEventListener(
    "pointermove",
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
      edge ||= requestAnimationFrame(followEdge);
      if (event.pointerId !== finger || gesture === "hold") {
        return;
      }
      event.stopImmediatePropagation();
      const far =
        Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP;
      if (gesture === "undecided") {
        if (!far) {
          return;
        }
        clearTimeout(hold);
        gesture = "scroll";
        surface.dispatchEvent(
          new PointerEvent("pointercancel", {
            pointerId: event.pointerId,
            pointerType: "mouse",
          })
        );
      }
      const moved = last.y - event.clientY;
      const elapsed = Math.max(event.timeStamp - last.time, 1);
      speed = (moved / elapsed) * 16;
      last = { y: event.clientY, time: event.timeStamp };
      scroll(start.x, start.y, moved);
    },
    { capture: true }
  );

  const lift = (event: PointerEvent) => {
    if (event.pointerId !== finger || event.pointerType !== "touch") {
      return;
    }
    clearTimeout(hold);
    finger = undefined;
    if (gesture === "scroll" && event.type === "pointerup") {
      glide = requestAnimationFrame(slide);
    }
  };
  surface.addEventListener("pointerup", lift, { capture: true });
  surface.addEventListener("pointercancel", lift, { capture: true });
}
