const root = document.documentElement;
document.getElementById("theme").addEventListener("click", () => {
  root.dataset.theme = root.dataset.theme === "night" ? "blue" : "night";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});

// Default to a static devnet example when scripts are disabled.
const selector = document.getElementById("clusters");
const command = document.getElementById("join-command");
const example = command.textContent;
function selectNetwork() {
  const network = selector.querySelector(":checked")?.value;
  if (!["devnet", "testnet", "mainnet"].includes(network)) return;
  command.textContent = example.replace("devnet", network);
}
selector.addEventListener("change", selectNetwork);
selector.hidden = false;
selectNetwork();

for (const pre of document.querySelectorAll(".steps pre")) {
  const block = document.createElement("div");
  block.className = "terminal";
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.innerHTML = '<span>Terminal</span><button type="button"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" width="16" height="16" aria-hidden="true"><rect x="7" y="7" width="10" height="11" rx="2"/><path d="M4 13H3a1 1 0 0 1-1-1V4a2 2 0 0 1 2-2h8a1 1 0 0 1 1 1v1"/></svg><span role="status">Copy</span></button>';
  const copy = bar.querySelector("button");
  const title = pre.closest("section").querySelector("h2").textContent;
  copy.setAttribute("aria-label", "Copy commands for " + title);
  const label = copy.querySelector("span");
  let timer;
  const reset = () => { clearTimeout(timer); label.textContent = "Copy"; };
  if (pre.contains(command)) selector.addEventListener("change", reset);
  copy.addEventListener("click", async () => {
    const text = pre.textContent;
    reset();
    try {
      await navigator.clipboard.writeText(text);
      if (pre.textContent !== text) return;
      label.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(pre);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      label.textContent = "Selected";
    }
    timer = setTimeout(reset, 2200);
  });
  pre.before(block);
  block.append(bar, pre);
}

const links = [...document.querySelectorAll(".outline a")];
const sections = links.map(a => document.querySelector(a.hash));
let active = -1;
function updateOutline() {
  const top = document.getElementById("nav").getBoundingClientRect().bottom + 64;
  let current = 0;
  for (let i = 1; i < sections.length; i++) {
    if (sections[i].getBoundingClientRect().top <= top) current = i;
  }
  if (scrollY + innerHeight >= root.scrollHeight - 2) current = links.length - 1;
  if (current === active) return;
  active = current;
  links.forEach((a, i) => {
    if (i === current) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  });
}
addEventListener("scroll", updateOutline, {passive: true});
addEventListener("resize", updateOutline);
updateOutline();
