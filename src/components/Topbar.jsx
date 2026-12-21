import { styled } from "styled-components";
import { useContext, useMemo, useState, useEffect } from "preact/hooks";
import purify from "dompurify";

import { DefaultButton } from "./CommonUI";
import ButtonGroup from "./ButtonGroup";
import Avatars from "./Avatars";
import { MystState } from "../mystState";
import { config } from "../config";
import { withShortcut } from "../utils/shortcutLabel";
import { useComputed, useSignal } from "@preact/signals";

// The version, and the build it was made from. Vite replaces these two
// identifiers at build time with what src-tauri/tauri.conf.json and git say
// (see vite.config.js). The typeof guard is what keeps this file usable when
// something other than Vite builds it: the replacement is textual, so it
// reads as a comparison between two literals there and costs nothing.
const appVersion = typeof __MYSTRAL_VERSION__ === "string" ? __MYSTRAL_VERSION__ : "";
const appBuild = typeof __MYSTRAL_BUILD__ === "string" ? __MYSTRAL_BUILD__ : "";

const renderMdLinks = (title) =>
  [...(title || "").matchAll(/\[(.+)\]\(([^\s]+)\)/g)].reduce(
    (prev, match) => prev.replace(match[0], `<a href="${match[2]}">${match[1]}</a>`),
    title,
  );

const Topbar = styled.div`
  z-index: 10;
  position: sticky;
  top: 0;
  padding: 0 20px;
  width: 100%;
  height: var(--topbar-h, 60px);
  background-color: var(--navbar-bg);

  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  box-sizing: border-box;

  .side {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;

    &:last-child {
      flex-shrink: 0;
    }
  }

  .btns {
    display: flex;
    gap: 10px;

    /* Pour les dropdowns gérés en JS */
    .dropdown-container {
      position: relative;
      display: flex;
      align-items: center;
    }

    /* Pour les dropdowns natifs CSS (comme ButtonGroup / "more") */
    > div {
      position: relative;
      display: flex;
      align-items: center;

      &:hover .btn-dropdown {
        display: block;
      }
    }
  }

  /* The buttons, and only the buttons, follow "topbarScale" from config.json.
     Everything else in the bar -- the title, the subtitle, the avatars -- is
     left at its own size, which is the point of the setting: the window zoom
     already scales the whole interface. The dropdown panels are laid out
     around their zoomed entries, so they widen with them instead of clipping
     their text. */
  button {
    zoom: var(--topbar-btn-zoom, 1);
  }

  /* What hangs below the bar is a menu, not a button: its entries, and the
     panels that hold them -- the settings, the file list -- keep the size of
     the interface they belong to. Scaling them was also the only
     inconsistency inside those panels, where a toggle or a caption is not a
     button and stayed put. */
  .btn-dropdown button {
    zoom: 1;
  }

  svg > path.inner-copy {
    transition: fill 0.4s ease;
  }

  button:not(:disabled):not(view-menu):not(.radio-icon):hover {
    background-color: var(--button-bg-hover);
    border: 1px solid var(--button-bg-hover);
    .inner-copy {
      fill: var(--button-bg-hover);
    }
  }

  .btn-dropdown {
    position: absolute;
    top: 100%;
    left: 0;
    padding-top: 6px;
    z-index: 20;
    display: none; /* Masqué par défaut pour les dropdowns purement CSS */

    &:hover {
      display: block;
    }

    .dropdown-content {
      padding: 8px;
      border-radius: var(--border-radius);
      box-shadow: 4px 4px 10px var(--box-shadow);
      background: var(--navbar-bg);
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 150px;
    }
  }

  /* Force l'affichage quand le wrapper JS injecte le composant */
  .dropdown-container .btn-dropdown {
    display: block;
  }

  /* Alignement à droite pour le panneau de droite */
  .side:last-child .btn-dropdown {
    left: auto;
    right: 0;
  }

  .dropdown-item {
    display: block;
    width: 100%;
    padding: 8px 12px;
    text-align: left;
    background: transparent;
    border: none;
    color: inherit;
    cursor: pointer;
    white-space: nowrap;
    border-radius: var(--border-radius);
    font-size: 0.9rem;

    &:hover {
      background-color: var(--button-bg-hover);
    }

    &:disabled {
      opacity: 0.45;
      cursor: default;
    }

    &:disabled:hover {
      background-color: transparent;
    }
  }

  @media print {
    & {
      display: none;
    }
  }
`;

const TitleBlock = styled.div`
  min-width: 0;
  overflow: hidden;
  font-family: "Lato";
  line-height: 1.2;
`;

const Title = styled.div`
  font-size: large;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  a {
    color: var(--accent-dark);
  }
`;

// Beside the title rather than inside it: the title is markdown rendered from
// an option, and an integrator who sets their own should not have to carry
// our version number in it. Its own element also keeps it out of the title's
// ellipsis when the window is narrow.
const Version = styled.span`
  flex: none;
  align-self: flex-start;
  font-size: 0.7rem;
  font-family: "Lato";
  color: var(--editor-subtitle);
  border: 1px solid var(--border);
  border-radius: var(--border-radius);
  margin-top: 2px;
  padding: 1px 6px;
  white-space: nowrap;
  cursor: default;
  user-select: text;
`;

const Subtitle = styled.div`
  margin-top: 2px;
  font-size: 0.8rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--editor-subtitle);

  a {
    color: var(--accent-dark);
  }

  .git-branch-link,
  .git-commit-link {
    cursor: pointer;
    color: var(--accent-dark);

    &:hover {
      text-decoration: underline;
    }
  }

  /* The working folder's name, which opens the menu of what can be opened
     from it. Written into the subtitle by the application layer, which is the
     only one that knows there is a file system at all. */
  .workdir-chip {
    cursor: pointer;
    color: var(--accent-dark);

    &:hover {
      text-decoration: underline;
    }
  }

  .workdir-caret {
    margin-left: 3px;
    font-size: 0.8em;
  }
`;

/**
 * The menu behind the working folder's name.
 *
 * Anchored to the bar rather than to the subtitle: the title block clips what
 * overflows it, which is what keeps a long title from pushing the buttons
 * about, and a menu drawn inside it would be cut off at the first line. The
 * bar is `position: sticky`, so it is a positioned ancestor already.
 */
const FolderMenuBox = styled.div`
  position: absolute;
  top: var(--topbar-h, 60px);
  z-index: 30;
  min-width: 16em;
  max-width: 32em;
  max-height: 60vh;
  overflow-y: auto;
  padding: 4px 0;
  background: var(--panel-bg);
  color: var(--char-col);
  border: 1px solid var(--border);
  border-radius: var(--border-radius, 6px);
  box-shadow: 0 2px 10px var(--box-shadow);
  font-family: "Lato";
  font-size: 0.8rem;
  text-align: left;

  .folder-path {
    padding: 2px 10px 4px;
    opacity: 0.6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    direction: rtl;
  }

  button {
    display: block;
    width: 100%;
    text-align: left;
    padding: 3px 10px;
    border: none;
    background: none;
    font: inherit;
    color: inherit;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;

    &:hover {
      background: var(--button-bg-hover);
    }
  }

  .folder-note {
    padding: 3px 10px;
    opacity: 0.6;
  }

  hr {
    border: none;
    border-top: 1px solid var(--border);
    margin: 4px 0;
  }
`;

/** Covers the window so that the next click anywhere closes the menu. */
const MenuBackdrop = styled.div`
  position: fixed;
  inset: 0;
  z-index: 29;
`;

/**
 * One folder at a time, walked rather than flattened.
 *
 * A project puts its chapters in `sections/` and its pictures in `figures/`,
 * so a flat list of everything underneath would be long, slow to build and
 * mostly pictures. The menu therefore reads one folder when it opens it, and
 * the folders inside it are entries one steps into -- a small file browser,
 * which is what the question "what else is there to open?" really asks.
 *
 * `browser` is the application layer's: it alone knows whether a folder here
 * is a path or a handle. See `folderBrowser` in mystState.
 */
const FolderMenu = ({ browser, left, onClose }) => {
  // Where we are, as the folders stepped into since the root. The root itself
  // is read again each time rather than kept: it changes when the document
  // changes, and a menu holding the folder of a tab one has left would be a
  // small lie that is hard to see.
  const [stack, setStack] = useState([]);
  const [listing, setListing] = useState(null);
  const [failure, setFailure] = useState(null);

  const root = browser.current?.() ?? null;
  const here = stack.length ? stack[stack.length - 1].ref : root;
  const path = [browser.name?.(root) || "…", ...stack.map((f) => f.name)].join(" / ");

  useEffect(() => {
    let alive = true;
    setListing(null);
    setFailure(null);
    Promise.resolve()
      .then(() => browser.list(here))
      .then(
        (result) => alive && setListing(result),
        (err) => alive && setFailure(String(err?.message ?? err)),
      );
    return () => {
      alive = false;
    };
  }, [here]);

  const open = async (ref) => {
    onClose();
    try {
      await browser.open(ref);
    } catch (err) {
      console.warn("[folder] could not open:", err);
    }
  };

  const empty = listing && !listing.folders.length && !listing.files.length;

  return (
    <>
      <MenuBackdrop onClick={onClose} />
      <FolderMenuBox style={{ left: `${left}px` }} onClick={(ev) => ev.stopPropagation()}>
        <div className="folder-path" title={path}>
          {path}
        </div>
        {stack.length > 0 && (
          <button type="button" onClick={() => setStack(stack.slice(0, -1))}>
            ← {stack.length > 1 ? stack[stack.length - 2].name : browser.name?.(root) || "…"}
          </button>
        )}
        {!root && <div className="folder-note">No folder yet.</div>}
        {root && listing === null && !failure && <div className="folder-note">reading…</div>}
        {failure && <div className="folder-note">{failure}</div>}
        {empty && <div className="folder-note">Nothing to open here.</div>}
        {listing?.folders.map((folder) => (
          <button key={`d:${folder.name}`} type="button" onClick={() => setStack([...stack, folder])} title={folder.name}>
            📁 {folder.name}
          </button>
        ))}
        {listing?.folders.length > 0 && listing?.files.length > 0 && <hr />}
        {listing?.files.map((file) => (
          <button key={`f:${file.name}`} type="button" onClick={() => open(file.ref)} title={file.name}>
            {file.name}
          </button>
        ))}
      </FolderMenuBox>
    </>
  );
};

const Alert = styled(DefaultButton)`
  padding: 0px 15px;
  margin-left: 10px;
  pointer-events: none;
  background-color: var(--accent-light);
  border: none;
  width: fit-content;
`;

export const TopbarButton = styled(DefaultButton)`
  border: ${(props) => (props.active ? "1px solid var(--accent)" : "1px solid var(--border)")};
  background-color: ${(props) => (props.active ? "var(--accent)" : "var(--button-bg)")};
  width: 40px;
`;

const ExitIcon = () => (
  <svg width="22" height="22" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <g clip-path="url(#clip0_367_5917)">
      <path
        d="M12.6667 4.27331L11.7267 3.33331L8.00004 7.05998L4.27337 3.33331L3.33337 4.27331L7.06004 7.99998L3.33337 11.7266L4.27337 12.6666L8.00004 8.93998L11.7267 12.6666L12.6667 11.7266L8.94004 7.99998L12.6667 4.27331Z"
        fill="currentColor"
      />
    </g>
    <defs>
      <clipPath id="clip0_367_5917">
        <rect width="16" height="16" fill="white" />
      </clipPath>
    </defs>
  </svg>
);

const FullscreenIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22" fill="none">
    <path d="M20.35 1.78003L12.61 9.51003" stroke-width="1.75" stroke="currentColor" />
    <path d="M14.88 1.08008H20.89V7.27008" stroke-width="1.75" stroke="currentColor" />
    <path d="M1.42999 20.3601L9.16999 12.6301" stroke-width="1.75" stroke="currentColor" />
    <path d="M6.90002 21.0601H0.890015V14.8701" stroke-width="1.75" stroke="currentColor" />
  </svg>
);

const SettingsIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 24 24">
    <g fill="currentColor" fill-rule="evenodd" clip-rule="evenodd">
      <path d="M12 8.25a3.75 3.75 0 1 0 0 7.5a3.75 3.75 0 0 0 0-7.5M9.75 12a2.25 2.25 0 1 1 4.5 0a2.25 2.25 0 0 1-4.5 0" />
      <path d="M11.975 1.25c-.445 0-.816 0-1.12.02a2.8 2.8 0 0 0-.907.19a2.75 2.75 0 0 0-1.489 1.488c-.145.35-.184.72-.2 1.122a.87.87 0 0 1-.415.731a.87.87 0 0 1-.841-.005c-.356-.188-.696-.339-1.072-.389a2.75 2.75 0 0 0-2.033.545a2.8 2.8 0 0 0-.617.691c-.17.254-.356.575-.578.96l-.025.044c-.223.385-.408.706-.542.98c-.14.286-.25.568-.29.88a2.75 2.75 0 0 0 .544 2.033c.231.301.532.52.872.734a.87.87 0 0 1 .426.726a.87.87 0 0 1-.426.726c-.34.214-.64.433-.872.734a2.75 2.75 0 0 0-.545 2.033c.041.312.15.594.29.88c.135.274.32.595.543.98l.025.044c.222.385.408.706.578.96c.177.263.367.5.617.69a2.75 2.75 0 0 0 2.033.546c.376-.05.716-.2 1.072-.389a.87.87 0 0 1 .84-.005a.86.86 0 0 1 .417.731c.015.402.054.772.2 1.122a2.75 2.75 0 0 0 1.488 1.489c.29.12.59.167.907.188c.304.021.675.021 1.12.021h.05c.445 0 .816 0 1.12-.02c.318-.022.617-.069.907-.19a2.75 2.75 0 0 0 1.489-1.488c.145-.35.184-.72.2-1.122a.87.87 0 0 1 .415-.732a.87.87 0 0 1 .841.006c.356.188.696.339 1.072.388a2.75 2.75 0 0 0 2.033-.544c.25-.192.44-.428.617-.691c.17-.254.356-.575.578-.96l.025-.044c.223-.385.408-.706.542-.98c.14-.286.25-.569.29-.88a2.75 2.75 0 0 0-.544-2.033c-.231-.301-.532-.52-.872-.734a.87.87 0 0 1-.426-.726c0-.278.152-.554.426-.726c.34-.214.64-.433.872-.734a2.75 2.75 0 0 0 .545-2.033a2.8 2.8 0 0 0-.29-.88a18 18 0 0 0-.543-.98l-.025-.044a18 18 0 0 0-.578-.96a2.8 2.8 0 0 0-.617-.69a2.75 2.75 0 0 0-2.033-.546c-.376.05-.716.2-1.072.389a.87.87 0 0 1-.84.005a.87.87 0 0 1-.417-.731c-.015-.402-.054-.772-.2-1.122a2.75 2.75 0 0 0-1.488-1.489c-.29-.12-.59-.167-.907-.188c-.304-.021-.675-.021-1.12-.021zm-1.453 1.595c.077-.032.194-.061.435-.078c.247-.017.567-.017 1.043-.017s.796 0 1.043.017c.241.017.358.046.435.078c.307.127.55.37.677.677c.04.096.073.247.086.604c.03.792.439 1.555 1.165 1.974s1.591.392 2.292.022c.316-.167.463-.214.567-.227a1.25 1.25 0 0 1 .924.247c.066.051.15.138.285.338c.139.206.299.483.537.895s.397.69.506.912c.107.217.14.333.15.416a1.25 1.25 0 0 1-.247.924c-.064.083-.178.187-.48.377c-.672.422-1.128 1.158-1.128 1.996s.456 1.574 1.128 1.996c.302.19.416.294.48.377c.202.263.29.595.247.924c-.01.083-.044.2-.15.416c-.109.223-.268.5-.506.912s-.399.689-.537.895c-.135.2-.219.287-.285.338a1.25 1.25 0 0 1-.924.247c-.104-.013-.25-.06-.567-.227c-.7-.37-1.566-.398-2.292.021s-1.135 1.183-1.165 1.975c-.013.357-.046.508-.086.604a1.25 1.25 0 0 1-.677.677c-.077.032-.194.061-.435.078c-.247.017-.567.017-1.043.017s-.796 0-1.043-.017c-.241-.017-.358-.046-.435-.078a1.25 1.25 0 0 1-.677-.677c-.04-.096-.073-.247-.086-.604c-.03-.792-.439-1.555-1.165-1.974s-1.591-.392-2.292-.022c-.316.167-.463.214-.567.227a1.25 1.25 0 0 1-.924-.247c-.066-.051-.15-.138-.285-.338a17 17 0 0 1-.537-.895c-.238-.412-.397-.69-.506-.912c-.107-.217-.14-.333-.15-.416a1.25 1.25 0 0 1 .247-.924c.064-.083.178-.187.48-.377c.672-.422 1.128-1.158 1.128-1.996s-.456-1.574-1.128-1.996c-.302-.19-.416-.294-.48-.377a1.25 1.25 0 0 1-.247-.924c.01-.083.044-.2.15-.416c.109-.223.268-.5.506-.912s.399-.689.537-.895c.135-.2.219-.287.285-.338a1.25 1.25 0 0 1 .924-.247c.104.013.25.06.567.227c.7.37 1.566.398 2.292-.022c.726-.419 1.135-1.182 1.165-1.974c.013-.357.046-.508.086-.604c.127-.307.37-.55.677-.677" />
    </g>
  </svg>
);

const CopyIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="22" viewBox="0 0 20 22" fill="none">
    <path d="M13.99 1.04004H1.37V16.64H13.99V1.04004Z" stroke-width="1.75" stroke="currentColor" />
    <path class="inner-copy" d="M18.63 5.51001H6.01001V21.11H18.63V5.51001Z" stroke-width="1.75" stroke="currentColor" fill="var(--button-bg)" />
  </svg>
);

const RefreshIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="23" height="23" viewBox="0 0 23 23" fill="none">
    <path d="M21.75 1V7.66H14.9" stroke-width="1.75" stroke="currentColor" />
    <path
      d="M21.65 12.5899C20.95 17.4199 16.78 21.1399 11.75 21.1399C6.23 21.1399 1.75 16.6599 1.75 11.1399C1.75 5.61989 6.23 1.13989 11.75 1.13989C16.24 1.13989 20.03 4.09989 21.3 8.16989"
      stroke-width="1.75"
      stroke="currentColor"
    />
  </svg>
);

const PrintPDFIcon = () => (
  <svg width="21" height="22" viewBox="0 0 21 22" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path stroke-width="0.2" d="M21 12.4286V11H16.7143V18.1429H18.1429V15.2857H20.2857V13.8571H18.1429V12.4286H21Z" fill="currentColor" />
    <path
      stroke-width="0.2"
      d="M13.1428 18.1429H10.2857V11H13.1428C14.3571 11 15.2857 11.9286 15.2857 13.1429V16C15.2857 17.2143 14.3571 18.1429 13.1428 18.1429ZM11.7143 16.7143H13.1428C13.5714 16.7143 13.8571 12.4286 13.1428 12.4286H11.7143V16.7143Z"
      fill="currentColor"
    />
    <path
      stroke-width="0.2"
      d="M7.42855 11H3.85712V18.1429H5.28569V16H7.42855C8.21426 16 8.85712 15.3571 8.85712 14.5714V12.4286C8.85712 11.6429 8.21426 11 7.42855 11ZM5.28569 14.5714V12.4286H7.42855V14.5714H5.28569Z"
      fill="currentColor"
    />
    <path d="M14 21H9.5H1V1H9M15 10V7.5M9 1H9.5L15 6.5V7.5M9 1V7.5H15" stroke="currentColor" stroke-width="1.75" />
  </svg>
);

const TemplatesIcon = () => (
  <svg width="20" height="22" viewBox="0 0 20 22" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M5 16L11 16" stroke="currentColor" stroke-width="1.75" />
    <path d="M1 21H10H19V12V6.5L13.5 1H1V6.5V12V21Z" stroke="currentColor" stroke-width="1.75" stroke-dasharray="6 3" />
    <path d="M5 12L15 12" stroke="currentColor" stroke-width="1.75" />
    <path d="M5 8L15 8" stroke="currentColor" stroke-width="1.75" />
  </svg>
);

const SourceIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="21" height="15" viewBox="0 0 21 15" fill="none">
    <path d="M15.31 2.8501L19.56 7.1001L15.19 11.4801" stroke-width="1.75" stroke="currentColor" />
    <path d="M5.75 11.4801L1.5 7.2201L5.88 2.8501" stroke-width="1.75" stroke="currentColor" />
    <path d="M12.35 0.340088L8.72 13.9901" stroke-width="1.75" stroke="currentColor" />
  </svg>
);

const PreviewIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="26" height="18" viewBox="0 0 26 18" fill="none">
    <path
      d="M13.01 11.5902C14.5675 11.5902 15.83 10.3276 15.83 8.7702C15.83 7.21275 14.5675 5.9502 13.01 5.9502C11.4526 5.9502 10.1899 7.21275 10.1899 8.7702C10.1899 10.3276 11.4526 11.5902 13.01 11.5902Z"
      stroke-width="1.75"
      stroke="currentColor"
    />
    <path
      d="M23.4301 9.80018C23.4301 9.80018 13.75 24.5402 2.58997 9.80018L1.98999 8.95018L2.59998 8.10018C2.59998 8.10018 12.2799 -6.63982 23.4399 8.10018L24.01 8.90018L23.4301 9.80018Z"
      stroke-width="1.75"
      stroke="currentColor"
    />
  </svg>
);

const BothIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="23" height="18" viewBox="0 0 23 18" fill="none">
    <path d="M21.84 1.65015H1.83997V16.6701H21.84V1.65015Z" stroke-width="1.75" stroke="currentColor" />
    <path d="M11.84 1.83008V16.6701" stroke-width="1.75" stroke="currentColor" />
  </svg>
);

const SlidesIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
    <rect x="1.5" y="2.5" width="13" height="9" rx="1" />
    <path d="M8 11.5v2M5.5 13.5h5" />
  </svg>
);

const InlinePreviewIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" fill="currentColor">
    <path d="M120-240v-80h520v80H120Zm664-40L584-480l200-200 56 56-144 144 144 144-56 56ZM120-440v-80h400v80H120Zm0-200v-80h520v80H120Z" />
  </svg>
);

const DiffIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="16" viewBox="0 0 24 16" fill="none">
    <path d="M21.23 11.0801H10.29" stroke-width="1.75" stroke="currentColor" />
    <path d="M17.86 6.71997L22.11 10.97L17.73 15.35" stroke-width="1.75" stroke="currentColor" />
    <path d="M2.22998 5.09009H13.17" stroke-width="1.75" stroke="currentColor" />
    <path d="M5.60999 9.44007L1.35999 5.19007L5.73999 0.820068" stroke-width="1.75" stroke="currentColor" />
  </svg>
);

const HelpIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
    <circle cx="8" cy="8" r="6.5" />
    <path d="M6.2 6.1a1.8 1.8 0 1 1 2.3 1.9c-.4.2-.6.5-.6.9v.4" stroke-linecap="round" />
    <circle cx="8" cy="11.6" r="0.75" fill="currentColor" stroke="none" />
  </svg>
);

const TocIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M16 12H3M16 18H3M16 6H3M21 12H21.01M21 18H21.01M21 6H21.01"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
);

const ResolvedIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="26" height="17" viewBox="0.5 -1 17 17" fill="none">
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M6.38496 5.09174C5.90507 5.09174 5.51465 5.48216 5.51465 5.96205C5.51465 6.18979 5.60412 6.41754 5.76679 6.58021C5.92947 6.74289 6.14908 6.83236 6.38496 6.83236C6.62084 6.83236 6.84045 6.74289 7.00313 6.58021C7.1658 6.41754 7.25527 6.19793 7.25527 5.96205C7.25527 5.48216 6.86485 5.09174 6.38496 5.09174Z"
      fill="currentColor"
    />
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M8.99629 5.09174C8.5164 5.09174 8.12598 5.48216 8.12598 5.96205C8.12598 6.18979 8.21545 6.41754 8.37812 6.58021C8.5408 6.74289 8.76041 6.83236 8.99629 6.83236C9.23217 6.83236 9.45178 6.74289 9.61445 6.58021C9.77713 6.41754 9.8666 6.19793 9.8666 5.96205C9.8666 5.48216 9.47618 5.09174 8.99629 5.09174Z"
      fill="currentColor"
    />
    <path
      fill-rule="evenodd"
      clip-rule="evenodd"
      d="M11.6066 5.09174C11.1267 5.09174 10.7363 5.48216 10.7363 5.96205C10.7363 6.18979 10.8258 6.41754 10.9885 6.58021C11.1511 6.74289 11.3708 6.83236 11.6066 6.83236C11.8425 6.83236 12.0621 6.74289 12.2248 6.58021C12.3875 6.41754 12.477 6.19793 12.477 5.96205C12.477 5.48216 12.0865 5.09174 11.6066 5.09174Z"
      fill="currentColor"
    />
    <path
      d="M17.1298 11.0375V0.862183H0.862305V10.8748L5.11626 10.9155L9.053 14.8522L12.884 11.0294L17.1298 11.0375Z"
      stroke="currentColor"
      stroke-width="1.5"
    />
  </svg>
);

const SuggestIcon = () => (
  <svg width="19" height="21" viewBox="0 0 19 21" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M2.08422 16.0583L1.31738 19.2613L4.6646 18.4945M2.08422 16.0583L14.6334 2L17.3174 4.48441L4.6646 18.4945M2.08422 16.0583L4.6646 18.4945"
      stroke="currentColor"
      stroke-width="1.75"
    />
  </svg>
);

/** A branch: a commit, and a second line leaving it. */
const GitIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <circle cx="7" cy="5" r="2.2" />
    <circle cx="7" cy="19" r="2.2" />
    <circle cx="17" cy="9" r="2.2" />
    <path d="M7 7.2v9.6" />
    <path d="M17 11.2c0 3.2-2.6 4.6-5.4 5.1" />
  </svg>
);

const icons = {
  git: GitIcon,
  fullscreen: FullscreenIcon,
  "copy-html": CopyIcon,
  refresh: RefreshIcon,
  "print-to-pdf": PrintPDFIcon,
  settings: SettingsIcon,
  templates: TemplatesIcon,
  "suggest-mode": SuggestIcon,
};

// Charge dynamiquement les options au survol
const OptionsDropdown = ({ button, onClose }) => {
  const [items, setItems] = useState([]);

  useEffect(() => {
    let isMounted = true;

    const fetchOptions = async () => {
      let rawOptions = button.options;

      if (typeof rawOptions === "function") {
        rawOptions = rawOptions();
      }

      if (rawOptions && typeof rawOptions.then === "function") {
        const res = await rawOptions;
        if (isMounted) setItems(res || []);
      } else {
        if (isMounted) setItems(rawOptions?.value || rawOptions || []);
      }
    };

    fetchOptions();

    return () => {
      isMounted = false;
    };
  }, [button]);

  return (
    <>
      {items.map((option, idx) => (
        <button
          key={option.id || idx}
          className="dropdown-item"
          type="button"
          disabled={Boolean(option.disabled)}
          title={option.tooltip}
          onClick={(ev) => {
            ev.stopPropagation();
            if (option.disabled) return;
            onClose();
            option.action?.(option);
          }}
        >
          {option.text || option.label}
        </button>
      ))}
    </>
  );
};

// Gère le survol et le montage dynamique du menu pour les boutons custom
const DropdownButtonWrapper = ({ button, children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const hasDropdown = Boolean(button.dropdown || button.options);

  if (!hasDropdown) return children;

  return (
    <div
      className="dropdown-container"
      onMouseEnter={() => setIsOpen(true)}
      onMouseLeave={() => setIsOpen(false)}
    >
      {children}
      {isOpen && (
        <div className="btn-dropdown">
          <div className="dropdown-content">
            {button.dropdown ? button.dropdown() : <OptionsDropdown button={button} onClose={() => setIsOpen(false)} />}
          </div>
        </div>
      )}
    </div>
  );
};



export const EditorTopbar = ({ alert, buttons }) => {
  const { options, editorView, collab, suggestMode } = useContext(MystState);
  const titleHtml = useComputed(() => purify.sanitize(renderMdLinks(options.title.value)));
  const subtitleHtml = useComputed(() => purify.sanitize(renderMdLinks(options.subtitle.value)));
  // Open, and where. The offset is measured from the bar at the moment of the
  // click and kept in pixels: the bar is the positioned ancestor, so a
  // difference of two rectangles taken in the same pass is right whatever the
  // interface is zoomed to.
  const [folderMenuLeft, setFolderMenuLeft] = useState(null);

  /** Opens or closes the folder menu when the event landed on the chip. */
  const toggleFolderMenu = (target) => {
    const chip = target?.closest?.(".workdir-chip");
    if (!chip || !options.folderBrowser.value) return false;
    const bar = chip.closest("#topbar");
    const left = bar ? chip.getBoundingClientRect().left - bar.getBoundingClientRect().left : 0;
    setFolderMenuLeft(folderMenuLeft === null ? left : null);
    return true;
  };
  const emptyDiff = useSignal(false);

  function setMode(value) {
    options.mode.value = value;
    localStorage.setItem("editorMode", value);
  }

  const editorModeButtons = useComputed(() => {
    // The binding each button answers to, shown in its tooltip. Read from the
    // configuration rather than written here: a reader who has changed a
    // shortcut in config.json is told the one that works, not the one that
    // used to. A mode with no binding simply shows its name.
    const keys = config.shortcuts ?? {};
    const modeButtons = [
      { id: "source", tooltip: withShortcut("Source", keys.modeSource), action: () => (setMode("Source")), icon: SourceIcon },
      { id: "preview", tooltip: withShortcut("Preview", keys.modePreview), action: () => (setMode("Preview")), icon: PreviewIcon },
      { id: "both", tooltip: withShortcut("Dual Pane", keys.modeDual), action: () => (setMode("Both")), icon: BothIcon },
      { id: "inline", tooltip: withShortcut("Inline Preview", keys.modeInline), action: () => (setMode("Inline")), icon: InlinePreviewIcon },
      {
        id: "diff",
        tooltip: emptyDiff.value ? "No changes to show" : null,
        text: "Diff View",
        disabled: emptyDiff.value,
        action: () => (options.mode.value = "Diff"),
        hover: () => (emptyDiff.value = options.initialText.value == editorView.value?.state?.doc?.toString?.()),
        icon: DiffIcon,
      },
      { id: "outline", text: "Table of Contents", action: () => (options.mode.value = "Outline"), icon: TocIcon },
      {
        id: "slides",
        text: "Slides",
        tooltip: withShortcut("The document cut into slides, at projector size", keys.modeSlides),
        action: () => setMode("Slides"),
        icon: SlidesIcon,
      },
    ];
    // Only while a site is being served: `options.siteUrl` is set by the
    // desktop build when `myst start` runs and empty everywhere else, so this
    // button exists exactly when it has somewhere to go.
    if (options.siteUrl.value) {
      modeButtons.push({
        id: "site",
        text: "MyST site",
        tooltip: withShortcut("The document as the published site renders it", keys.modeSite),
        action: () => setMode("Site"),
        icon: PreviewIcon,
      });
    }
    // The documentation, in the same kind of pane as the site. Always there,
    // unlike the site button: it needs nothing to be running.
    modeButtons.push({
      id: "help",
      text: "Documentation",
      tooltip: withShortcut("The documentation, in a pane", keys.modeHelp),
      action: () => setMode("Help"),
      icon: HelpIcon,
    });
    if (options.collaboration.value.resolvingCommentsEnabled) {
      modeButtons.push({ id: "resolved", text: "Resolved", action: () => (options.mode.value = "Resolved"), icon: ResolvedIcon });
    }

    return modeButtons;
  });

  const clickedId = useComputed(() => editorModeButtons.value.findIndex((b) => b.id[0].toUpperCase() + b.id.slice(1) === options.mode.value));

  const buttonsLeft = useMemo(
    () => buttons.map((b) => ({ ...b, icon: b.icon || icons[b.id] })).filter((b) => b.icon),
    [buttons],
  );
  const textButtons = useMemo(() => buttons.filter((b) => b.text), [buttons]);

  return (
    <Topbar id="topbar">
      <div className="side">
        <div className="btns">
          {buttonsLeft.map((button) => (
            <DropdownButtonWrapper key={button.id} button={button}>
              <TopbarButton
                className="icon"
                active={button.active?.({ suggestMode })}
                type="button"
                // A function rather than a string when the text follows
                // something -- git's branch and count, say. Called here, in the
                // render, so reading a signal inside it subscribes; the memo
                // above copies the button and would otherwise have frozen a
                // getter's value at the moment it was spread.
                title={typeof button.tooltip === "function" ? button.tooltip() : button.tooltip}
                name={button.id}
                onClick={button.action}
              >
                {typeof button.icon == "function" ? <button.icon /> : <img src={button.icon} />}
              </TopbarButton>
            </DropdownButtonWrapper>
          ))}
        </div>
        {alert.value && <Alert className="topbar-alert"> {alert} </Alert>}
        {options.showTitle.value && (
          <TitleBlock>
            <Title id="document-title" dangerouslySetInnerHTML={{ __html: titleHtml.value }} />
            {options.subtitle.value && (
              <Subtitle
                id="document-subtitle"
                dangerouslySetInnerHTML={{ __html: subtitleHtml.value }}
                onClick={(ev) => {
                  // The folder's name is written into the subtitle as HTML by
                  // whoever set it, so the click is recognised by what it
                  // landed on rather than by a handler of its own.
                  if (toggleFolderMenu(ev.target)) return;
                  options.onSubtitleClick.value?.(ev);
                }}
                // It says `role="button"`, so it answers to a keyboard like
                // one. Nothing else in the subtitle is focusable, so this
                // costs one test on a line nobody types in.
                onKeyDown={(ev) => {
                  if (ev.key !== "Enter" && ev.key !== " ") return;
                  if (toggleFolderMenu(ev.target)) ev.preventDefault();
                }}
              />
            )}
          </TitleBlock>
        )}
        {options.showTitle.value && appVersion && <Version title={appBuild ? `Built from ${appBuild}` : undefined}>v{appVersion}</Version>}
        {folderMenuLeft !== null && options.folderBrowser.value && (
          <FolderMenu browser={options.folderBrowser.value} left={folderMenuLeft} onClose={() => setFolderMenuLeft(null)} />
        )}
      </div>
      <div className="side">
        {/* Avatars only make sense against a collaboration server: in local mode (the desktop app, or a browser opened without collab_server) Yjs syncs over a BroadcastChannel with no peer, so the user list can only ever hold the local user. */}
        {collab.value?.settings?.mode === "websocket" && <Avatars />}
        {textButtons.length > 0 && (
          <div className="btns">
            {textButtons.map((b) => (
              <DropdownButtonWrapper key={b.id} button={b}>
                <DefaultButton type="button" onClick={b.action} title={b.tooltip}>
                  {b.text}
                </DefaultButton>
              </DropdownButtonWrapper>
            ))}
          </div>
        )}
        {options.showModeButtons.value && <ButtonGroup buttons={editorModeButtons} clickedId={clickedId.value} mainButtonsNum={4} />}

        {options.onExit.value && (
          <TopbarButton className="icon" active={false} type="button" title={"Quit"} name={"Quit"} onClick={() => options.onExit.value()}>
            <ExitIcon></ExitIcon>
          </TopbarButton>
        )}
      </div>
    </Topbar>
  );
};