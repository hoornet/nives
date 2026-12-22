// The Nives memory page. Fact text comes from chat, so it only ever reaches the
// page through textContent and input values, never as HTML.
"use strict";

const TEXT = {
  en: {
    title: "What Nives remembers",
    intro: "Correct or forget anything that isn't right. Nives learns new things from your conversations.",
    loading: "Loading…",
    household: "Everyone in the house",
    mine: "Only for you",
    empty: "Nothing yet.",
    correct: "Correct",
    forget: "Forget",
    save: "Save",
    cancel: "Cancel",
    forgetSure: "Forget this for good, with its earlier versions?",
    yesForget: "Yes, forget",
    no: "No",
    forgotten: "Forgotten in the last 30 days",
    forgottenWhy:
      "Someone who wasn't signed in to Home Assistant asked Nives to forget these, for example by voice. Nives no longer uses them.",
    forgottenAt: (when) => `Forgotten on ${when}`,
    replaced: (n) => `Replaced in the last 30 days (${n})`,
    replacedBy: (text) => `Now: ${text}`,
    replacedNothing: "No longer in use",
    putBack: "Put back",
    previous: (text) => `Before: ${text}`,
    putPrevious: "Put the earlier one back",
    saving: "Saving…",
    deleteNow: "Delete now",
    notPutBack: "That one can't be put back: the same thing is already remembered, or it is gone.",
    notDeleted: "That one is in use again, so it wasn't deleted.",
    failed: "That didn't work. Try again in a moment.",
    noSecrets: "Nives doesn't keep door, alarm or Wi-Fi codes, PINs or passwords. Write it without the code.",
    hidden: "Hidden here: a code, PIN or password. Nives no longer keeps these.",
    hiddenShort: "a code, hidden here",
    noHousehold:
      "Nives hasn't heard from Home Assistant yet. This fills in once Home Assistant has loaded the Nives integration.",
    waiting:
      "Your earlier memories haven't been moved to the new memory yet. Nives tries again every 10 minutes.",
    freshExplain:
      "If they can't be read, you can start with an empty memory. The old data stays on disk for 30 days but isn't used.",
    freshButton: "Start with an empty memory",
    freshSure: "Sure? The earlier memories won't be moved after this.",
    freshYes: "Yes, start empty",
    freshAdminOnly: "An administrator can start with an empty memory here.",
    categories: {
      identity: "Who's who",
      preference: "Preferences",
      device: "Devices",
      pattern: "Routines",
      baseline: "Normal readings",
      correction: "Corrections",
    },
  },
  sl: {
    title: "Kaj si Nives zapomni",
    intro: "Popravite ali pozabite, kar ni prav. Novih stvari se Nives nauči iz pogovorov.",
    loading: "Nalaganje …",
    household: "Za vse v hiši",
    mine: "Samo za vas",
    empty: "Še nič.",
    correct: "Popravi",
    forget: "Pozabi",
    save: "Shrani",
    cancel: "Prekliči",
    forgetSure: "To pozabim za vedno, skupaj s prejšnjimi različicami?",
    yesForget: "Da, pozabi",
    no: "Ne",
    forgotten: "Pozabljeno v zadnjih 30 dneh",
    forgottenWhy:
      "Nekdo, ki ni bil prijavljen v Home Assistant, je prosil Nives, naj to pozabi, na primer z glasom. Nives tega ne uporablja več.",
    forgottenAt: (when) => `Pozabljeno: ${when}`,
    replaced: (n) => `Zamenjano v zadnjih 30 dneh (${n})`,
    replacedBy: (text) => `Zdaj: ${text}`,
    replacedNothing: "Ni več v rabi",
    putBack: "Vrni",
    previous: (text) => `Prej: ${text}`,
    putPrevious: "Vrni prejšnje",
    saving: "Shranjujem …",
    deleteNow: "Izbriši zdaj",
    notPutBack: "Tega ni mogoče vrniti: enako je že zapomnjeno ali pa ga ni več.",
    notDeleted: "To je spet v rabi, zato ni izbrisano.",
    failed: "Ni uspelo. Poskusite čez trenutek.",
    noSecrets: "Nives ne hrani kod za vrata, alarm ali Wi-Fi, PIN-ov in gesel. Napišite brez kode.",
    hidden: "Tukaj skrito: koda, PIN ali geslo. Nives tega ne hrani več.",
    hiddenShort: "koda, tukaj skrita",
    noHousehold:
      "Home Assistant še ni naložil integracije Nives. Prikaz se napolni, ko jo naloži.",
    waiting: "Prejšnji spomini še niso preneseni v novi spomin. Nives poskusi znova vsakih 10 minut.",
    freshExplain:
      "Če jih ni mogoče prebrati, lahko začnete s praznim spominom. Stari podatki ostanejo na disku še 30 dni, a se ne uporabljajo.",
    freshButton: "Začni s praznim spominom",
    freshSure: "Ste prepričani? Prejšnji spomini potem ne bodo več preneseni.",
    freshYes: "Da, začni s praznim",
    freshAdminOnly: "Skrbnik lahko tukaj začne s praznim spominom.",
    categories: {
      identity: "Kdo je kdo",
      preference: "Želje",
      device: "Naprave",
      pattern: "Navade",
      baseline: "Običajne vrednosti",
      correction: "Popravki",
    },
  },
};

const lang = (navigator.languages || [navigator.language || "en"]).some((l) => /^sl\b/i.test(l)) ? "sl" : "en";
const t = TEXT[lang];
// Dates the way this browser's region writes them, "en-GB" for one.
const region = (navigator.languages || [navigator.language || "en"]).find((l) => l.toLowerCase().startsWith(lang)) || lang;
const CATEGORY_ORDER = ["identity", "preference", "device", "pattern", "baseline", "correction"];
const MAX_LENGTH = 500;
// Which "Replaced" lists are open, so they stay open while the page redraws.
const openReplaced = new Set();
// Set from the server's answer: someone who may look but not change anything.
let readOnly = false;
// A change is being saved. Saving can take a few seconds on slow disks, and a
// second click meanwhile would send the change twice.
let busy = false;
// Every button ignores clicks for this long after it was made. The page redraws
// after a change, and the second click of a double-click would otherwise land on
// whatever is in that place by then.
const SETTLE_MS = 400;

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "text") node.textContent = value;
    else if (key === "onclick") node.addEventListener("click", settled(value));
    else node.setAttribute(key, value);
  }
  for (const child of children) node.append(child);
  return node;
}

function say(message) {
  $("status").textContent = message || "";
}

async function call(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? { "X-Nives-Page": "1" } : { "X-Nives-Page": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  return response;
}

/** Runs a change, then shows the memory as it is now. */
async function act(method, path, body, refusedMessage) {
  if (busy) return;
  busy = true;
  usable(false);
  say(t.saving);
  try {
    const response = await call(method, path, body);
    say("");
    if (response.status === 409 && refusedMessage) say(refusedMessage);
    else if (response.status === 422) say(t.noSecrets);
    // Deleting something that is already gone did what was asked.
    else if (!response.ok && !(method === "DELETE" && response.status === 404)) say(t.failed);
  } catch {
    say(t.failed);
  }
  // Until the page shows the change, another one could be made to what was there before.
  await load();
  busy = false;
}

/** Turns everything that can make a change on or off. */
function usable(on) {
  for (const control of $("content").querySelectorAll("button, input")) control.disabled = !on;
}

/** A click handler that ignores clicks for a moment after it was made. */
function settled(handler) {
  const shownAt = performance.now();
  return (event) => {
    if (performance.now() - shownAt >= SETTLE_MS) handler(event);
  };
}

function factRow(which, fact) {
  const base = `api/memories/${which}/facts/${encodeURIComponent(fact.id)}`;
  const row = el("li");
  const hidden = fact.content === null;
  const text = hidden ? t.hidden : fact.content;
  const before = () => {
    const previous = fact.previous;
    if (!previous) return [];
    const line = el("small", { text: t.previous(previous.content ?? t.hiddenShort) });
    // One with a code in it can't be put back.
    if (!readOnly && previous.content !== null) {
      line.append(
        el("button", {
          type: "button",
          text: t.putPrevious,
          onclick: () => act("POST", `api/memories/${which}/replaced/${encodeURIComponent(previous.id)}/restore`, undefined, t.notPutBack),
        })
      );
    }
    return [line];
  };
  const show = () => {
    const buttons = [];
    if (!hidden) buttons.push(el("button", { type: "button", text: t.correct, onclick: edit }));
    buttons.push(el("button", { type: "button", class: "danger", text: t.forget, onclick: ask }));
    row.replaceChildren(
      el("span", { class: hidden ? "text muted" : "text" }, [text, ...before()]),
      ...(readOnly ? [] : [el("span", { class: "buttons" }, buttons)])
    );
  };
  const edit = () => {
    const input = el("input", { type: "text", maxlength: String(MAX_LENGTH) });
    input.value = fact.content;
    const save = () => {
      const content = input.value.trim();
      if (!content || content === fact.content) return show();
      act("PUT", base, { content });
    };
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") save();
      if (event.key === "Escape") show();
    });
    row.replaceChildren(
      input,
      el("span", { class: "buttons" }, [
        el("button", { type: "button", class: "primary", text: t.save, onclick: save }),
        el("button", { type: "button", text: t.cancel, onclick: show }),
      ])
    );
    input.focus();
  };
  const ask = () => {
    row.replaceChildren(
      el("span", { class: "text" }, [text, el("small", { text: t.forgetSure })]),
      el("span", { class: "buttons" }, [
        el("button", { type: "button", class: "danger", text: t.yesForget, onclick: () => act("DELETE", base) }),
        el("button", { type: "button", text: t.no, onclick: show }),
      ])
    );
  };
  show();
  return row;
}

const when = (iso) =>
  new Date(iso).toLocaleString(region, { day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });

/** A replaced or forgotten fact, with a line that says what became of it. */
function goneRow(which, fact, note) {
  const base = `api/memories/${which}/replaced/${encodeURIComponent(fact.id)}`;
  const hidden = fact.content === null;
  const buttons = [];
  if (!hidden) {
    buttons.push(
      el("button", {
        type: "button",
        text: t.putBack,
        onclick: () => act("POST", `${base}/restore`, undefined, t.notPutBack),
      })
    );
  }
  buttons.push(el("button", { type: "button", class: "danger", text: t.deleteNow, onclick: () => act("DELETE", base, undefined, t.notDeleted) }));
  return el("li", {}, [
    el("span", { class: hidden ? "text muted" : "text" }, [hidden ? t.hidden : fact.content, el("small", { text: note })]),
    ...(readOnly ? [] : [el("span", { class: "buttons" }, buttons)]),
  ]);
}

const became = ({ replacedBy }) =>
  replacedBy === null ? t.replacedNothing : t.replacedBy(replacedBy.content ?? t.hiddenShort);

function memorySection(memory) {
  const section = el("section", { class: "card" }, [el("h2", { text: t[memory.which] })]);
  if (memory.facts.length === 0) section.append(el("p", { class: "muted", text: t.empty }));
  for (const category of CATEGORY_ORDER) {
    const facts = memory.facts.filter((f) => f.category === category);
    if (facts.length === 0) continue;
    section.append(
      el("h3", { text: t.categories[category] }),
      el("ul", {}, facts.map((f) => factRow(memory.which, f)))
    );
  }
  if (memory.forgotten.length > 0) {
    section.append(
      el("h3", { text: t.forgotten }),
      el("p", { class: "muted", text: t.forgottenWhy }),
      el("ul", {}, memory.forgotten.map((f) => goneRow(memory.which, f, t.forgottenAt(when(f.at)))))
    );
  }
  if (memory.replaced.length > 0) {
    const details = el("details", openReplaced.has(memory.which) ? { open: "" } : {}, [
      el("summary", { text: t.replaced(memory.replaced.length) }),
      el("ul", {}, memory.replaced.map((f) => goneRow(memory.which, f, became(f)))),
    ]);
    details.addEventListener("toggle", () => {
      if (details.open) openReplaced.add(memory.which);
      else openReplaced.delete(memory.which);
    });
    section.append(details);
  }
  return section;
}

function waitingSection(admin) {
  const section = el("section", { class: "card" }, [el("p", { text: t.waiting })]);
  if (!admin) {
    section.append(el("p", { class: "muted", text: t.freshAdminOnly }));
    return section;
  }
  const area = el("div");
  const offer = () =>
    area.replaceChildren(
      el("p", { class: "muted", text: t.freshExplain }),
      el("button", { type: "button", class: "danger", text: t.freshButton, onclick: sure })
    );
  const sure = () =>
    area.replaceChildren(
      el("p", { text: t.freshSure }),
      el("span", { class: "buttons" }, [
        el("button", { type: "button", class: "danger", text: t.freshYes, onclick: () => act("POST", "api/start-fresh") }),
        el("button", { type: "button", text: t.no, onclick: offer }),
      ])
    );
  offer();
  section.append(area);
  return section;
}

async function load() {
  let state;
  try {
    const response = await call("GET", "api/state");
    if (!response.ok) throw new Error(String(response.status));
    state = await response.json();
  } catch {
    say(t.failed);
    // Whatever is on the page can still be used.
    usable(true);
    return;
  }
  readOnly = Boolean(state.viewer.readOnly);
  const content = $("content");
  if (state.waiting) content.replaceChildren(waitingSection(state.viewer.admin));
  else if (!state.household) content.replaceChildren(el("p", { class: "muted", text: t.noHousehold }));
  else content.replaceChildren(...state.memories.map(memorySection));
}

document.documentElement.lang = lang;
$("title").textContent = t.title;
$("intro").textContent = t.intro;
$("content").replaceChildren(el("p", { class: "muted", text: t.loading }));
load();
