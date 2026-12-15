// Local two-player racing. bindCouch() wires the dock's #couch-open button to a self-contained full-screen
// modal; while it is open body.couch-playing is set so the main game's own gamepad reading yields.
import "./couch.css";
import { CouchApp, PLAYING_CLASS } from "./app";

export { PLAYING_CLASS };

export interface CouchHandle {
  /** Opens the two-player modal (no-op if it is already open). */
  open(): void;
  /** Closes it and puts everything back. */
  close(): void;
  /** Closes it and stops listening for the open button. */
  dispose(): void;
  readonly isOpen: boolean;
}

let bound: CouchHandle | null = null;

/** Call once at startup. Further calls return the same handle. */
export function bindCouch(): CouchHandle {
  if (bound) return bound;
  let app: CouchApp | null = null;
  const open = () => {
    if (app) return;
    const button = document.getElementById("couch-open");
    app = new CouchApp(() => {
      app = null;
    }, button);
    app.open();
  };
  // Delegated, so the button may be added to the dock after this runs.
  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest("#couch-open")) {
      event.preventDefault();
      open();
    }
  };
  document.addEventListener("click", onClick);
  bound = {
    open,
    close: () => app?.close(),
    dispose: () => {
      app?.close();
      document.removeEventListener("click", onClick);
      bound = null;
    },
    get isOpen() {
      return app !== null;
    },
  };
  return bound;
}
