// Each chapter and section has a normal fragment URL. Without JavaScript
// the entire book remains readable and every link still reaches its target.
(() => {
  const docs = document.querySelector("main.docs");
  const byId = id => document.getElementById(id);
  const sidebar = docs.querySelector(".d-side");
  const panel = byId("doc-panel"), nav = byId("doc-nav");
  const menu = byId("doc-menu"), search = byId("doc-search");
  const list = byId("doc-hits"), results = byId("doc-results");
  const outline = byId("doc-outline"), pager = docs.querySelector(".d-turn");
  const pages = [...docs.querySelectorAll("article")];
  const links = [...nav.querySelectorAll("a")];
  const compact = matchMedia("(max-width:780px)");
  const index = [];
  const paragraphs = node => node.textContent.replace(/\s+/g," ").trim();
  let current, sections = [], scheduled = false;
  const text = (tag, label) => {
    const el = document.createElement(tag);
    el.textContent = label;
    return el;
  };
  const jump = (id, label) => {
    const a = text("a", label);
    a.href = "#" + id;
    return a;
  };
  function copyButton(button, value, label) {
    let reset;
    button.addEventListener("click", async () => {
      const target = button.querySelector("span") || button;
      const notice = byId("doc-notice");
      clearTimeout(reset);
      try {
        await navigator.clipboard.writeText(value());
        target.textContent = "Copied";
        notice.textContent = "Copied to clipboard.";
      } catch {
        const range = document.createRange();
        const code = button.previousElementSibling;
        if (code?.tagName === "CODE") {
          range.selectNodeContents(code);
          window.getSelection().removeAllRanges();
          window.getSelection().addRange(range);
          notice.textContent = "Code selected. Use your browser’s Copy command.";
          target.textContent = "Selected";
        } else {
          notice.textContent = "Use your browser’s address bar to copy the link.";
          target.textContent = "Copy from address bar";
        }
      }
      reset = setTimeout(() => { target.textContent = label; notice.textContent = ""; }, 2000);
    });
  }

  for (const [i, page] of pages.entries()) {
    let section = { id:page.id, title:paragraphs(links[i]), body:"", group:"" };
    index.push(section);
    for (const child of page.children) {
      if (child.tagName === "H2") {
        section = { id:child.id, title:paragraphs(child), body:"", group:paragraphs(links[i]) };
        index.push(section);
        const anchor = jump(child.id,"#");
        anchor.className = "d-anchor";
        anchor.setAttribute("aria-label", "Link to " + section.title);
        child.append(anchor);
        child.tabIndex = -1;
      } else {
        const copy = child.cloneNode(true);
        for (const el of copy.querySelectorAll("dt,dd,b,li")) el.after(" ");
        section.body += paragraphs(copy) + " ";
      }
    }
  }
  for (const a of docs.querySelectorAll(".d-paths a")) {
    const icon = nav.querySelector('a[href="' + a.hash + '"] svg');
    if (icon) a.prepend(icon.cloneNode(true));
  }
  for (const pre of docs.querySelectorAll("article pre")) {
    const button = text("button","Copy");
    button.type = "button";
    button.setAttribute("aria-label","Copy " + pre.dataset.kind + (pre.dataset.kind === "Terminal" ? " commands" : " example"));
    pre.append(button);
    copyButton(button, () => pre.querySelector("code").textContent, "Copy");
  }
  copyButton(byId("doc-link"), () => {
    const url = new URL(location.href);
    if (!url.hash || url.hash === "#top") url.hash = current.id;
    return url.href;
  }, "Copy link");

  // Customize the examples locally. Only forward a canonical public account,
  // never the submitted URL, its query string or an arbitrary origin.
  function lpExamples() {
    const area = byId("lp-start");
    if (!area) return;
    const input = byId("lp-sale"), action = byId("lp-open"), hint = byId("lp-hint");
    const options = [...area.querySelectorAll('input[name="lp-policy"]')];
    const prepare = byId("lp-request"), review = byId("lp-review"), prompt = byId("lp-prompt");
    const original = prompt.textContent;
    function address(value) {
      const text = value.trim();
      const pubkey = text.match(/^https:\/\/(?:www\.)?leanclient\.app\/presales\/([1-9A-HJ-NP-Za-km-z]{32,44})\/?(?:[?#].*)?$/)?.[1] || text;
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pubkey)) return "";
      let n = 0n;
      const digits = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
      for (const c of pubkey) n = n * 58n + BigInt(digits.indexOf(c));
      let bytes = pubkey.match(/^1*/)[0].length;
      if (!n) return "";
      while (n) { bytes++; n >>= 8n; }
      return bytes === 32 ? pubkey : "";
    }
    const params = new URLSearchParams(location.search);
    if (params.getAll("lp").length === 1) input.value = address(params.get("lp"));
    if (params.getAll("policy").length === 1 && params.get("policy") === "fees") options[1].checked = true;
    function update() {
      const id = address(input.value), invalid = !!input.value.trim() && !id;
      const policy = options.find(el=>el.checked).value;
      const presale = id || "[sale address]";
      const sample = (name,args) => JSON.stringify({name,arguments:args},null,2);
      prepare.textContent = sample("prepare_lp_proof",{presale,policy});
      review.textContent = sample("review_fair_launch",{presale,require_proven_lp_custody:true});
      prompt.textContent = original.replace("[sale address]",presale).replace('"no-sign"',JSON.stringify(policy));
      input.setAttribute("aria-invalid",String(invalid));
      hint.textContent = invalid ? "Enter a 32-byte Solana address or a leanclient.app/presales/ link." :
        id ? "Examples updated. The proof form checks eligibility on mainnet." :
        "Optional. Add the public sale address to fill in the form and MCP examples.";
      if (invalid) action.removeAttribute("href");
      else action.href = "/directory/submit?"+(id ? "lp="+id : "template=lp")+"&policy="+policy;
      action.setAttribute("aria-disabled", String(invalid));
      action.textContent = id ? "Open prefilled form →" : "Open proof form →";
    }
    input.addEventListener("input",update);
    for (const option of options) option.addEventListener("change",update);
    area.hidden = false;
    update();
  }
  lpExamples();

  function setOpen(open) {
    docs.classList.toggle("d-open", open);
    menu.setAttribute("aria-expanded", String(open));
  }
  function clearSearch() {
    search.value = "";
    results.hidden = true;
    byId("doc-clear").hidden = true;
    nav.hidden = false;
    list.replaceChildren();
    panel.scrollTop = 0;
  }
  function close() {
    clearSearch();
    setOpen(false);
  }
  function searchDocs() {
    const query = search.value.trim().toLowerCase().replace(/\bpresales?\b/g, "fair launch");
    if (!query) return clearSearch();
    const terms = query.split(/\s+/);
    const hits = [];
    for (const record of index) {
      const title = record.title.toLowerCase();
      const body = record.body.toLowerCase();
      if (!terms.every(word => (title+" "+body).includes(word))) continue;
      const score = (title === query ? 100 : 0) + terms.filter(t => title.includes(t)).length * 5 +
        (body.includes(query) ? 1 : 0);
      hits.push({ ...record, score });
    }
    hits.sort((a,b) => b.score - a.score);
    setOpen(true);
    results.hidden = false;
    byId("doc-clear").hidden = false;
    nav.hidden = true;
    byId("doc-count").textContent = !hits.length ? "No results. Try a token, topic or tool name." :
      hits.length + (hits.length === 1 ? " result" : " results");
    list.replaceChildren();
    for (const hit of hits) {
      const a = jump(hit.id,"");
      if (hit.group) a.append(text("small",hit.group));
      a.append(text("strong",hit.title));
      const haystack = hit.body.toLowerCase();
      const term = terms.find(t => haystack.includes(t));
      if (term) {
        const pos = haystack.indexOf(term);
        const start = Math.max(0,pos - 24), end = pos + term.length;
        const detail = text("small", (start ? "…" : "") + hit.body.slice(start,pos));
        detail.append(text("mark",hit.body.slice(pos,end)),hit.body.slice(end,end+41) +
          (hit.body.length > end + 41 ? "…" : ""));
        a.append(detail);
      }
      list.append(a);
    }
    panel.scrollTop = 0;
  }
  function markSection() {
    scheduled = false;
    const top = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) + 32;
    let selected = 0;
    for (const [i, section] of sections.entries()) {
      if (section.getBoundingClientRect().top <= top) selected = i;
    }
    if (scrollY + innerHeight >= document.documentElement.scrollHeight - 3) selected = sections.length - 1;
    [...outline.children].forEach((a,i) => {
      if (i === selected) a.setAttribute("aria-current","location");
      else a.removeAttribute("aria-current");
    });
  }

  function show(focus) {
    const target = byId(location.hash.slice(1));
    const page = target?.closest(".docs article") || (target === docs && current) || pages[0];
    const i = pages.indexOf(page);
    close();
    if (page !== current) {
      current = page;
      for (const p of pages) p.hidden = p !== page;
      for (const a of links) a.removeAttribute("aria-current");
      links[i].setAttribute("aria-current","page");
      docs.querySelector(".d-up").href = "#" + current.id;
      byId("doc-section").textContent = paragraphs(links[i]);
      document.title = (i ? paragraphs(links[i]) + " · " : "") + "Docs · Lean Client";
      sections = [...page.querySelectorAll("h2")];
      outline.replaceChildren(...sections.map(h => jump(h.id,h.firstChild.textContent)));
      pager.replaceChildren();
      for (const index of [i-1,i+1]) {
        if (!pages[index]) continue;
        const link = jump(pages[index].id, "");
        link.rel = index < i ? "prev" : "next";
        const name = text("span",paragraphs(links[index]));
        name.prepend(text("small", index < i ? "Previous" : "Next"));
        link.append(name);
        pager.append(link);
      }
    }
    if (!compact.matches) {
      const rect = links[i].getBoundingClientRect(), bounds = panel.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom)
        panel.scrollTop += rect.top - bounds.top - 28;
    }
    const heading = target?.matches("h2") ? target : null;
    if (focus) (heading || page).focus({ preventScroll:true });
    if (heading) heading.scrollIntoView({ block:"start" });
    else if (focus || target) scrollTo(0,0);
    markSection();
  }

  menu.addEventListener("click", () => {
    if (!results.hidden) { clearSearch(); setOpen(true); }
    else setOpen(!docs.classList.contains("d-open"));
  });
  search.addEventListener("input", searchDocs);
  search.addEventListener("focus", () => { if (compact.matches) setOpen(true); });
  byId("doc-clear").addEventListener("click", () => { clearSearch(); search.focus(); });
  document.addEventListener("keydown", event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const active = document.activeElement;
    if (event.key === "/" && !active.matches("input,textarea,select,[contenteditable]")) {
      event.preventDefault();
      search.focus({ preventScroll:true });
      search.select();
      return;
    }
    if (event.key === "Escape" && (sidebar.contains(active) || docs.classList.contains("d-open"))) {
      event.preventDefault();
      close();
      if (compact.matches) menu.focus(); else search.blur();
      return;
    }
    if (active === search && event.key === "Enter" && !results.hidden) {
      event.preventDefault();
      list.firstElementChild?.click();
      return;
    }
    if (active === search || list.contains(active)) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = active === search ? list.firstElementChild :
          event.key === "ArrowDown" ? active.nextElementSibling : active.previousElementSibling || search;
        next?.focus();
      }
    }
  });
  document.addEventListener("pointerdown", event => {
    if (compact.matches && !sidebar.contains(event.target)) close();
  });
  sidebar.addEventListener("focusout", event => {
    if (compact.matches && event.relatedTarget && !sidebar.contains(event.relatedTarget)) close();
  });
  docs.addEventListener("click", event => {
    const a = event.target.closest('a[href^="#"]');
    if (a && a.hash === location.hash && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      show(true);
    }
  });
  addEventListener("hashchange", () => show(true));
  addEventListener("scroll", () => {
    if (!scheduled) { scheduled = true; requestAnimationFrame(markSection); }
  }, { passive:true });
  compact.addEventListener("change", close);
  docs.classList.add("d-ready");
  show(false);
})();
