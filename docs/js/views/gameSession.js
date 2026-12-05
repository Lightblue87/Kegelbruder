// GameSessionView + ReadyScreen — port of GameSessionView.swift / ContentView's ReadyScreen.
import { escapeHtml } from "../format.js";
import { emptyState } from "../components.js";
import { bindNumField } from "../numpad.js";

export function renderReadyScreen() {
  return `
    <div class="kb-ready">
      <div class="icon-tile"><img src="./icons/icon.svg" alt="" /></div>
      <h1>Bereit zum Kegeln!</h1>
      <p>Starte ein neues Spiel, um die Punkteingabe zu öffnen.</p>
      <button class="kb-btn prominent" data-act="start">▶ Neues Spiel starten</button>
    </div>
  `;
}

export function bindReadyScreen(el, actions) {
  el.querySelector("[data-act='start']")?.addEventListener("click", () => actions.starteNeuesSpiel());
}

function summe(p) {
  return p.punkte.reduce((a, b) => a + b, 0);
}

/** Alle vier Runden bei allen Spielern eingetragen? Dann wird „Abrechnung“ hervorgehoben. */
export function alleRundenGespielt(players) {
  return players.length > 0 && players.every((p) => p.punkte.every((v) => v > 0));
}

/**
 * Was unter dem Namen steht: Abstand zur Spitze, Gleichstände bei Punkten
 * (müssen laut §5 gestochen werden) und wer die meisten Pumpen hat.
 */
export function spielstandHinweise(players) {
  const summen = new Map(players.map((p) => [p.name, summe(p)]));
  const werte = [...summen.values()];
  const spitze = Math.max(0, ...werte);
  const anzahlMitSumme = (s) => werte.filter((w) => w === s).length;
  const alleinVorn = spitze > 0 && anzahlMitSumme(spitze) === 1;
  const zweiter = Math.max(0, ...werte.filter((w) => w < spitze));
  const maxPumpen = Math.max(0, ...players.map((p) => p.pumpen));
  const mitMaxPumpen = players.filter((p) => p.pumpen === maxPumpen).length;

  const out = {};
  for (const p of players) {
    const s = summen.get(p.name);
    const h = { fuehrt: false, abstand: "", gleichstand: false, pumpen: "" };
    if (spitze > 0) {
      if (s === spitze && alleinVorn) {
        h.fuehrt = true;
        h.abstand = `+${spitze - zweiter} vorn`;
      } else if (s < spitze) {
        h.abstand = `−${spitze - s} zur Spitze`;
      }
      h.gleichstand = s > 0 && anzahlMitSumme(s) > 1;
    }
    if (maxPumpen > 0 && p.pumpen === maxPumpen) {
      h.pumpen = mitMaxPumpen === 1 ? "Meiste Pumpen" : "Pumpen gleich";
    }
    out[p.name] = h;
  }
  return out;
}

export function renderGameSession(vm) {
  if (vm.players.length === 0) {
    return emptyState("🎳", "Keine aktiven Spieler", "Starte ein neues Spiel über die Seitenleiste.");
  }
  const hinweise = spielstandHinweise(vm.players);
  const fertig = alleRundenGespielt(vm.players);

  const rows = vm.players
    .map((p) => {
      const h = hinweise[p.name];
      const pills = [
        p.typ === "Gast" ? `<span class="kb-pill guest">Gast</span>` : "",
        h.gleichstand ? `<span class="kb-pill gold">Gleichstand</span>` : "",
        h.pumpen ? `<span class="kb-pill pumpe">${h.pumpen}</span>` : "",
      ].join("");
      return `
      <div class="game-row ${h.fuehrt ? "winner" : ""}" data-player="${escapeHtml(p.name)}">
        <div class="col-name">
          <div class="pname">
            ${escapeHtml(p.name)} ${h.fuehrt ? `<span aria-label="führt">👑</span>` : ""}
          </div>
          ${h.abstand || pills ? `<div class="pmeta">${h.abstand ? `<span class="pabstand">${h.abstand}</span>` : ""}${pills}</div>` : ""}
        </div>
        <div class="col-cat">${counterCell(p.name, "pumpen", p.pumpen, "var(--kb-pumpe)")}</div>
        <div class="col-cat">${counterCell(p.name, "neuner", p.neuner, "var(--kb-neuner)")}</div>
        <div class="col-cat">${counterCell(p.name, "kranz", p.kranz, "var(--kb-kranz)")}</div>
        ${[0, 1, 2, 3]
          .map(
            (i) => `<div class="col-rd"><button class="score-cell" data-score="${escapeHtml(p.name)}" data-runde="${i}" aria-label="${escapeHtml(p.name)} Runde ${i + 1}">${p.punkte[i] > 0 ? p.punkte[i] : ""}</button></div>`
          )
          .join("")}
        <div class="col-sum">${summe(p)}</div>
      </div>
    `;
    })
    .join("");

  return `
    <div class="game-header-bar">
      <div>
        <h1>Spielstand</h1>
        <div class="meta">Runde ${vm.runde} · ${vm.players.length} Spieler</div>
      </div>
      <button class="kb-btn ${fertig ? "prominent" : ""}" data-act="abrechnung">€ Abrechnung</button>
    </div>
    <div class="game-table-wrap">
      <div class="game-table-scroll">
        <div class="game-table">
          <div class="game-row header">
            <div class="col-name">Spieler</div>
            <div class="col-cat" style="color:var(--kb-pumpe)">Pumpen</div>
            <div class="col-cat" style="color:var(--kb-neuner)">Neuner</div>
            <div class="col-cat" style="color:var(--kb-kranz)">Kranz</div>
            <div class="col-rd">Rd 1</div>
            <div class="col-rd">Rd 2</div>
            <div class="col-rd">Rd 3</div>
            <div class="col-rd">Rd 4</div>
            <div class="col-sum">Summe</div>
          </div>
          ${rows}
        </div>
      </div>
    </div>
  `;
}

function counterCell(name, field, value, color) {
  return `
    <div class="counter-cell">
      <button data-counter="${escapeHtml(name)}" data-field="${field}" data-delta="-1" style="color:${value > 0 ? color : "var(--kb-text-tertiary)"}">−</button>
      <span class="val" style="color:${value > 0 ? color : "var(--kb-text-tertiary)"}">${value}</span>
      <button data-counter="${escapeHtml(name)}" data-field="${field}" data-delta="1" style="color:${color}">+</button>
    </div>
  `;
}

export function bindGameSession(el, vm, actions) {
  el.querySelectorAll("[data-act='abrechnung']").forEach((b) => b.addEventListener("click", () => actions.abrechnungStarten()));

  // iPhone: Hinweis am rechten Rand, solange dort noch Spalten verborgen sind.
  const scroller = el.querySelector(".game-table-scroll");
  const wrap = el.querySelector(".game-table-wrap");
  if (scroller && wrap) {
    const update = () =>
      wrap.classList.toggle("more-right", scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2);
    scroller.addEventListener("scroll", update, { passive: true });
    update();
  }

  el.querySelectorAll("[data-counter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const name = btn.dataset.counter;
      const field = btn.dataset.field;
      const delta = Number(btn.dataset.delta);
      if (field === "pumpen") vm.updatePumpen(name, delta);
      else if (field === "neuner") vm.updateNeuner(name, delta);
      else if (field === "kranz") vm.updateKranz(name, delta);
      actions.rerender();
    });
  });

  el.querySelectorAll("[data-score]").forEach((btn) => {
    bindNumField(
      btn,
      () => {
        const name = btn.dataset.score;
        const runde = Number(btn.dataset.runde);
        const p = vm.players.find((p) => p.name === name);
        const v = p?.punkte[runde] || 0;
        return v > 0 ? String(v) : "";
      },
      (val) => {
        const name = btn.dataset.score;
        const runde = Number(btn.dataset.runde);
        vm.updatePunkte(name, runde, parseInt(val, 10) || 0);
        actions.rerender();
      },
      { allowsDecimal: false, placeholder: "" }
    );
  });
}
