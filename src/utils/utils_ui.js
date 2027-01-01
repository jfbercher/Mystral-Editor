// Petit utilitaire de notification Toast
//
// Un toast est "persistant" -- il attend un geste de l'utilisateur au lieu de
// s'effacer seul -- dans deux cas :
//   * `action` vaut { label, onClick } : un bouton est ajouté, et le faire
//     disparaître tout seul risquerait de le laisser passer inaperçu ;
//   * `duration` vaut 0 : pour un avertissement structurel, long à lire, dont
//     on veut être sûr qu'il a été vu.
// Dans les deux cas une croix de fermeture est ajoutée, et la touche Échap
// ferme le toast.  Avec une durée non nulle et sans action, le comportement
// d'origine est inchangé.
/**
 * One line asked for, with somewhere to type it.
 *
 * `window.prompt` would have done, in a browser. The desktop build's webview
 * does not implement it on every platform -- it answers null without showing
 * anything, which is a dialog that silently never appears -- so the editor
 * asks for itself. Returns the text, or null if the question was dismissed.
 *
 * Escape and the backdrop both mean no, Enter means yes, and the field has
 * the focus on the way in: a question one has to reach for the mouse to
 * answer is a question asked badly.
 */
export function askForText({ title, placeholder = "", value = "", confirm = "OK" } = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div");
    Object.assign(backdrop.style, {
      position: "fixed",
      inset: "0",
      background: "rgba(0,0,0,0.45)",
      zIndex: "10000",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    });

    const box = document.createElement("div");
    Object.assign(box.style, {
      background: "#ffffff",
      color: "#111111",
      padding: "18px",
      borderRadius: "10px",
      boxShadow: "0 12px 40px rgba(0,0,0,0.35)",
      width: "min(34rem, calc(100vw - 40px))",
      display: "flex",
      flexDirection: "column",
      gap: "12px",
      font: "14px -apple-system, system-ui, sans-serif",
    });

    const label = document.createElement("div");
    label.textContent = title ?? "";
    label.style.fontWeight = "600";

    const field = document.createElement("input");
    field.type = "text";
    field.placeholder = placeholder;
    field.value = value;
    Object.assign(field.style, {
      padding: "8px 10px",
      border: "1px solid #b9c0c7",
      borderRadius: "6px",
      font: "inherit",
      width: "100%",
      boxSizing: "border-box",
    });

    const row = document.createElement("div");
    Object.assign(row.style, { display: "flex", justifyContent: "flex-end", gap: "8px" });
    const button = (text, primary) => {
      const element = document.createElement("button");
      element.type = "button";
      element.textContent = text;
      Object.assign(element.style, {
        padding: "7px 14px",
        borderRadius: "6px",
        border: primary ? "none" : "1px solid #b9c0c7",
        background: primary ? "#1971c2" : "#ffffff",
        color: primary ? "#ffffff" : "#111111",
        font: "inherit",
        cursor: "pointer",
      });
      return element;
    };
    const cancel = button("Cancel", false);
    const ok = button(confirm, true);
    row.append(cancel, ok);
    box.append(label, field, row);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    field.focus();
    field.select();

    let settled = false;
    const settle = (answer) => {
      if (settled) return;
      settled = true;
      document.removeEventListener("keydown", onKey, true);
      backdrop.remove();
      resolve(answer);
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") settle(null);
      else if (ev.key === "Enter" && document.activeElement === field) settle(field.value.trim() || null);
      else return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    document.addEventListener("keydown", onKey, true);
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) settle(null);
    });
    cancel.addEventListener("click", () => settle(null));
    ok.addEventListener("click", () => settle(field.value.trim() || null));
  });
}

export function showToast(message, type = "success", duration = 2000, action = null) {
  // Supprime un éventuel toast déjà présent
  const existingToast = document.getElementById("app-toast");
  if (existingToast) existingToast.remove();

  const persistent = Boolean(action) || duration === 0;

  const toast = document.createElement("div");
  toast.id = "app-toast";
  // A persistent toast is laid out in two rows: the message with the dismiss
  // cross, then the action button under it, aligned right. Side by side, as it
  // used to be, the message kept a column of its own and never ran under the
  // button -- a long sentence came out squeezed into half the width.
  let actionRow = null;
  if (persistent) {
    toast.setAttribute("role", "alert");
    toast.style.display = "flex";
    toast.style.flexDirection = "column";
    toast.style.gap = "10px";
    toast.style.maxWidth = "min(30rem, calc(100vw - 40px))";

    const head = document.createElement("div");
    head.style.display = "flex";
    head.style.alignItems = "flex-start";
    head.style.gap = "12px";

    const label = document.createElement("span");
    label.textContent = message;
    label.style.flex = "1";
    head.appendChild(label);
    toast.appendChild(head);
    toast._head = head;

    actionRow = document.createElement("div");
    actionRow.style.display = "flex";
    actionRow.style.justifyContent = "flex-end";
    actionRow.style.gap = "8px";
  } else {
    toast.textContent = message;
  }

  // Styles de base intégrés
  Object.assign(toast.style, {
    position: "fixed",
    top: "20px",
    right: "20px",
    padding: "10px 18px",
    borderRadius: "6px",
    // Three tones: something went wrong, something is worth knowing, and the
    // ordinary yellow for everything else.
    backgroundColor: type === "error" ? "#e74c3c" : type === "warning" ? "#f39c12" : "#ebe344",
    color: "#000000",
    fontWeight: "500",
    fontSize: "14px",
    boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
    zIndex: "9999",
    opacity: "0",
    transform: "translateY(10px)",
    transition: "all 0.25s ease-in-out",
  });

  // Registered below for persistent toasts; dismiss() unhooks it so a closed
  // toast never leaves a stray keydown listener behind.
  let onKey = null;
  const dismiss = () => {
    if (onKey) { document.removeEventListener("keydown", onKey); onKey = null; }
    toast.style.opacity = "0";
    toast.style.transform = "translateY(10px)";
    setTimeout(() => toast.remove(), 450);
  };

  if (persistent) {
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "\u2715";
    close.setAttribute("aria-label", "Dismiss");
    Object.assign(close.style, {
      border: "0", background: "transparent", font: "inherit", fontSize: "14px",
      lineHeight: "1.4", cursor: "pointer", color: "inherit", padding: "0 0 0 2px",
    });
    close.addEventListener("click", dismiss);

    // Échap ferme aussi : un toast persistant ne doit jamais rester coincé.
    onKey = (e) => { if (e.key === "Escape") dismiss(); };
    document.addEventListener("keydown", onKey);

    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action.label;
      Object.assign(button.style, {
        padding: ".3rem .7rem", borderRadius: "4px", border: "1px solid rgba(0,0,0,.35)",
        background: "rgba(255,255,255,.75)", font: "inherit", fontSize: "13px",
        fontWeight: "600", cursor: "pointer", whiteSpace: "nowrap",
      });
      button.addEventListener("click", () => { dismiss(); action.onClick(); });
      actionRow.appendChild(button);
    }

    toast._head.appendChild(close);
    if (actionRow.childElementCount) toast.appendChild(actionRow);
  }

  document.body.appendChild(toast);

  // Animation d'entrée
  requestAnimationFrame(() => {
    toast.style.opacity = "1";
    toast.style.transform = "translateY(0)";
  });

  // Animation de sortie et suppression (sauf si le toast attend l'utilisateur)
  if (!persistent) setTimeout(dismiss, duration);
}

/**
 * Creates and manages the Update Progress Overlay
 */
export function createUpdateUI() {
  let modal = document.getElementById("update-modal");
  
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "update-modal";
    
    Object.assign(modal.style, {
      position: "fixed",
      top: "0",
      left: "0",
      width: "100vw",
      height: "100vh",
      backgroundColor: "rgba(0, 0, 0, 0.65)",
      backdropFilter: "blur(4px)",
      display: "none",
      justifyContent: "center",
      alignItems: "center",
      zIndex: "999999",
      fontFamily: "system-ui, -apple-system, sans-serif"
    });

    modal.innerHTML = `
      <div style="
        background: #ffffff;
        color: #1a1a1a;
        padding: 24px 28px;
        border-radius: 12px;
        box-shadow: 0 10px 25px rgba(0,0,0,0.3);
        width: 360px;
        max-width: 90vw;
        text-align: center;
      ">
        <h3 style="margin: 0 0 10px 0; font-size: 1.15rem; color: #111;">Updating Application</h3>
        <p id="update-progress-text" style="margin: 0 0 16px 0; font-size: 0.88rem; color: #555;">Preparing download...</p>
        <div style="width: 100%; background: #e0e0e0; border-radius: 8px; overflow: hidden; height: 10px;">
          <div id="update-progress-bar" style="width: 0%; height: 100%; background: #2563eb; transition: width 0.2s ease;"></div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
  }

  const progressText = document.getElementById("update-progress-text");
  const progressBar = document.getElementById("update-progress-bar");

  return {
    show() {
      modal.style.display = "flex";
    },
    update(percent, text) {
      modal.style.display = "flex";
      if (progressBar) progressBar.style.width = `${percent}%`;
      if (progressText && text) progressText.innerText = text;
    },
    hide() {
      modal.style.display = "none";
    }
  };
}